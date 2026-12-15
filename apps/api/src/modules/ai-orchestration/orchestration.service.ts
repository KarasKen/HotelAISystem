import { Injectable, Logger } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { PrismaService } from "../../prisma/prisma.service";
import { IntentPipeline } from "./intent.pipeline";
import { SafetyService } from "./safety/safety.service";
import { StaffBridgeService } from "./staff-bridge.service";
import { TaskDraftService } from "./task-draft/task-draft.service";

export type TurnResult = Awaited<ReturnType<OrchestrationService["handleTurn"]>>;

@Injectable()
export class OrchestrationService {
  private readonly logger = new Logger(OrchestrationService.name);

  constructor(
    private readonly safety: SafetyService,
    private readonly intent: IntentPipeline,
    private readonly drafts: TaskDraftService,
    private readonly staffBridge: StaffBridgeService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * 对客三分类：
   * 1) chitchat — 只回复，不通知
   * 2) room_service — 通知经理 + 生成任务
   * 3) relay — 用聊天把诉求发给经理，经理回复后 AI 转述
   */
  async handleTurn(
    actor: AuthPrincipal,
    input: {
      hotel_id: string;
      branch_id: string;
      text: string;
      conversation_id?: string;
      message_id?: string;
      prior_slots?: Record<string, unknown>;
      hotel_handoff_script?: string;
      room_id?: string | null;
      onReplyDelta?: (text: string) => void;
    },
  ) {
    const totalStarted = Date.now();
    const safety = this.safety.evaluate({
      text: input.text,
      hotel_handoff_script: input.hotel_handoff_script,
    });
    if (safety.hit) {
      if (safety.reply_text) input.onReplyDelta?.(safety.reply_text);
      let notify = null as Awaited<ReturnType<StaffBridgeService["notifyManager"]>> | null;
      try {
        notify = await this.staffBridge.notifyManager(actor, {
          branch_id: input.branch_id,
          kind: "relay",
          guest_text: input.text,
          summary: "紧急/风险诉求",
          room_label: await this.roomLabel(input.room_id),
        });
      } catch (error) {
        this.logger.warn(
          `safety notify failed: ${error instanceof Error ? error.message : "unknown"}`,
        );
      }
      await this.safety.recordHandoff(actor, {
        hotel_id: input.hotel_id,
        branch_id: input.branch_id,
        conversation_id: input.conversation_id,
        flags: safety.flags,
        text: input.text,
      });
      return {
        stage: "safety_handoff" as const,
        safety,
        intent: null,
        draft: null,
        knowledge: null,
        notify,
        timing: { total_ms: Date.now() - totalStarted, intent_source: "safety" },
      };
    }

    const intent = await this.intent.recognize({
      hotel_id: input.hotel_id,
      text: input.text,
      prior_slots: input.prior_slots,
      onReplyDelta: input.onReplyDelta,
    });
    const { timing: intentTiming, route, staff_summary, ...intentBody } = intent;
    const roomLabel = await this.roomLabel(input.room_id);
    const reply =
      intentBody.reply_text ??
      (route === "chitchat"
        ? "我在呢。"
        : route === "room_service"
          ? "好的，我这就安排，并通知经理。"
          : "好的，我帮您转告经理，有回复马上告诉您。");

    if (!intentBody.reply_text) input.onReplyDelta?.(reply);
    intentBody.reply_text = reply;

    if (route === "chitchat") {
      return {
        stage: "chitchat" as const,
        safety: { hit: false },
        intent: intentBody,
        route,
        draft: null,
        knowledge: null,
        notify: null,
        timing: {
          total_ms: Date.now() - totalStarted,
          intent_source: intentTiming.source,
          intent_ms: intentTiming.ms,
          first_reply_ms: intentTiming.first_reply_ms,
        },
      };
    }

    if (route === "room_service") {
      const draft = await this.drafts.createDraft({
        hotel_id: input.hotel_id,
        branch_id: input.branch_id,
        service_code: "guest_service",
        slots: {
          guest_text: input.text,
          summary: staff_summary ?? input.text,
          ...(roomLabel ? { room_label: roomLabel } : {}),
          ...intentBody.slots,
        },
        conversation_id: input.conversation_id,
        message_id: input.message_id,
        room_id: input.room_id ?? null,
      });
      const confirmed = await this.drafts.confirm(actor, draft.id);
      let notify = null as Awaited<ReturnType<StaffBridgeService["notifyManager"]>> | null;
      try {
        notify = await this.staffBridge.notifyManager(actor, {
          branch_id: input.branch_id,
          kind: "room_service",
          guest_text: input.text,
          summary: staff_summary ?? input.text,
          task_id: confirmed.task_id,
          room_label: roomLabel,
        });
      } catch (error) {
        this.logger.warn(
          `room_service notify failed: ${error instanceof Error ? error.message : "unknown"}`,
        );
      }
      return {
        stage: "room_service" as const,
        safety: { hit: false },
        intent: intentBody,
        route,
        draft: confirmed.draft,
        task_id: confirmed.task_id,
        knowledge: null,
        notify,
        timing: {
          total_ms: Date.now() - totalStarted,
          intent_source: intentTiming.source,
          intent_ms: intentTiming.ms,
          first_reply_ms: intentTiming.first_reply_ms,
        },
      };
    }

    let notify = null as Awaited<ReturnType<StaffBridgeService["notifyManager"]>> | null;
    try {
      notify = await this.staffBridge.notifyManager(actor, {
        branch_id: input.branch_id,
        kind: "relay",
        guest_text: input.text,
        summary: staff_summary ?? input.text,
        room_label: roomLabel,
      });
    } catch (error) {
      this.logger.warn(
        `relay notify failed: ${error instanceof Error ? error.message : "unknown"}`,
      );
      intentBody.reply_text = "我暂时联系不上经理，请稍后再试，或直接联系前台。";
      input.onReplyDelta?.(intentBody.reply_text);
    }

    return {
      stage: "relay" as const,
      safety: { hit: false },
      intent: intentBody,
      route,
      draft: null,
      knowledge: null,
      notify,
      timing: {
        total_ms: Date.now() - totalStarted,
        intent_source: intentTiming.source,
        intent_ms: intentTiming.ms,
        first_reply_ms: intentTiming.first_reply_ms,
      },
    };
  }

  listStaffReplies(actor: AuthPrincipal, afterMessageId?: string | null) {
    return this.staffBridge.listPendingStaffReplies(actor, afterMessageId);
  }

  private async roomLabel(roomId?: string | null) {
    if (!roomId) return null;
    const room = await this.prisma.room.findUnique({
      where: { id: roomId },
      select: { roomNumber: true, displayName: true },
    });
    return room?.roomNumber || room?.displayName || null;
  }
}
