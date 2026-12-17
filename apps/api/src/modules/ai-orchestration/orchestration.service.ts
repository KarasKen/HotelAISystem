import { Injectable, Logger } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, AiKind } from "@hotel/domain";
import { PrismaService } from "../../prisma/prisma.service";
import { ServicePolicyService, type BranchPolicy } from "../service-policy/service-policy.service";
import { GuestStayChatService } from "./guest-stay-chat.service";
import { IntentPipeline } from "./intent.pipeline";
import { SafetyService } from "./safety/safety.service";
import { StaffBridgeService } from "./staff-bridge.service";
import { TaskDraftService } from "./task-draft/task-draft.service";

/** 回复里是否在承诺“已安排 / 已通知 / 马上送”这类已经办事的话 */
export function claimsArrangement(reply: string | undefined): boolean {
  if (!reply) return false;
  return /(已经?|这就|马上|立刻|立即|稍后就|帮您|为您).{0,6}(安排|通知|送|处理|联系|派|转告|转达)/.test(reply);
}

export type TurnResult = Awaited<ReturnType<OrchestrationService["handleTurn"]>>;

@Injectable()
export class OrchestrationService {
  private readonly logger = new Logger(OrchestrationService.name);

  constructor(
    private readonly safety: SafetyService,
    private readonly intent: IntentPipeline,
    private readonly drafts: TaskDraftService,
    private readonly staffBridge: StaffBridgeService,
    private readonly guestStayChat: GuestStayChatService,
    private readonly prisma: PrismaService,
    private readonly policies: ServicePolicyService,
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
      client_message_id?: string;
      prior_slots?: Record<string, unknown>;
      hotel_handoff_script?: string;
      room_id?: string | null;
      onReplyDelta?: (text: string) => void;
    },
  ) {
    const totalStarted = Date.now();
    const aiProfile = await this.resolveAiProfile(actor);
    const stayCtx = await this.guestStayChat.resolveActiveStay(actor, input.room_id ?? aiProfile?.room_id);
    const roomId = input.room_id ?? stayCtx?.room_id ?? aiProfile?.room_id ?? null;

    // 客房 AI：未「开放」服务时不连大模型（与是否绑房无关）
    const isRoomAi =
      actor.role === AccountRole.AI &&
      (!aiProfile?.kind || aiProfile.kind === AiKind.ROOM);
    if (isRoomAi && aiProfile?.stay_open === false) {
      const deny =
        "本房尚未开放住次，智能服务暂未接通。请前台或经理开放后再使用。";
      input.onReplyDelta?.(deny);
      return {
        stage: "chitchat" as const,
        safety: { hit: false },
        intent: { reply_text: deny },
        route: "chitchat",
        draft: null,
        knowledge: null,
        notify: null,
        stay_id: null,
        conversation_id: input.conversation_id ?? null,
        ai_kind: aiProfile?.kind ?? AiKind.ROOM,
        stay_open: false,
        timing: {
          total_ms: Date.now() - totalStarted,
          intent_source: "stay_closed",
        },
      };
    }
    if (actor.role === AccountRole.GUEST && !stayCtx) {
      const deny = "当前没有有效住次，暂时无法使用客房服务。请联系前台办理开放。";
      input.onReplyDelta?.(deny);
      return {
        stage: "chitchat" as const,
        safety: { hit: false },
        intent: { reply_text: deny },
        route: "chitchat",
        draft: null,
        knowledge: null,
        notify: null,
        stay_id: null,
        conversation_id: input.conversation_id ?? null,
        stay_open: false,
        timing: {
          total_ms: Date.now() - totalStarted,
          intent_source: "stay_closed",
        },
      };
    }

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
          room_label: await this.roomLabel(roomId),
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
      const persisted = await this.persistGuestTurn(actor, input, safety.reply_text ?? "", roomId);
      return {
        stage: "safety_handoff" as const,
        safety,
        intent: null,
        draft: null,
        knowledge: null,
        notify,
        stay_id: persisted?.stay_id ?? stayCtx?.stay_id ?? null,
        conversation_id: persisted?.conversation_id ?? input.conversation_id ?? null,
        timing: { total_ms: Date.now() - totalStarted, intent_source: "safety" },
      };
    }

    // 先对照本分店的服务类目 / 禁止类目 / 酒店规矩（对客 AI 才需要；前台与播报 AI 不下单）
    const policy: BranchPolicy = await this.policies
      .load(input.hotel_id, input.branch_id)
      .catch((error: unknown) => {
        this.logger.warn(`load service policy failed: ${error instanceof Error ? error.message : "unknown"}`);
        return { services: [], forbidden: [], rules: [] };
      });
    const hardForbidden =
      aiProfile?.kind === AiKind.FRONT_DESK || aiProfile?.kind === AiKind.BROADCAST
        ? null
        : this.policies.matchForbidden(policy, input.text);
    if (hardForbidden) {
      // 客人直接点名了禁止类目：不再走模型，礼貌回绝，不生成任务
      const deny = this.policies.forbiddenReply(hardForbidden);
      input.onReplyDelta?.(deny);
      const persistedDeny = await this.persistGuestTurn(actor, input, deny, roomId);
      return {
        stage: "chitchat" as const,
        safety: { hit: false },
        intent: { reply_text: deny, coverage: "forbidden" as const },
        route: "chitchat",
        draft: null,
        knowledge: null,
        notify: null,
        stay_id: persistedDeny?.stay_id ?? stayCtx?.stay_id ?? null,
        conversation_id: persistedDeny?.conversation_id ?? input.conversation_id ?? null,
        timing: { total_ms: Date.now() - totalStarted, intent_source: "policy_forbidden" },
      };
    }

    const intent = await this.intent.recognize({
      hotel_id: input.hotel_id,
      text: input.text,
      prior_slots: input.prior_slots,
      ...(aiProfile?.kind === AiKind.FRONT_DESK || aiProfile?.kind === AiKind.BROADCAST
        ? {}
        : { policy_context: this.policies.buildPromptContext(policy) }),
      onReplyDelta: input.onReplyDelta,
    });
    const { timing: intentTiming, route: rawRoute, staff_summary, coverage, ...intentBody } = intent;
    // 前台 AI：接待介绍酒店，不下达客房任务
    let route = rawRoute;
    if (aiProfile?.kind === AiKind.FRONT_DESK && (rawRoute === "room_service" || rawRoute === "relay")) {
      route = "chitchat";
      intentBody.reply_text =
        intentBody.reply_text ??
        "好的，我来为您介绍。若需要客房送物、清扫或报修，请联系房间里的客房 AI，或让前台同事帮您安排。";
      input.onReplyDelta?.(intentBody.reply_text);
    }
    if (aiProfile?.kind === AiKind.BROADCAST) {
      const deny =
        "我是任务播报员，只负责语音播报新任务，不接待客人点单。请使用客房 AI 或前台。";
      input.onReplyDelta?.(deny);
      return {
        stage: "chitchat" as const,
        safety: { hit: false },
        intent: { ...intentBody, reply_text: deny },
        route: "chitchat",
        draft: null,
        knowledge: null,
        notify: null,
        stay_id: stayCtx?.stay_id ?? null,
        conversation_id: input.conversation_id ?? null,
        ai_kind: aiProfile.kind,
        timing: {
          total_ms: Date.now() - totalStarted,
          intent_source: "broadcast_guard",
          intent_ms: intentTiming.ms,
          first_reply_ms: intentTiming.first_reply_ms,
        },
      };
    }

    // 对照本分店服务设置的结论（前台 / 播报 AI 不参与）
    let relayTask = false;
    if (aiProfile?.kind !== AiKind.FRONT_DESK) {
      if (coverage === "forbidden") {
        // 明令禁止：礼貌回绝，不通知、不下任务
        route = "chitchat";
        if (!intentBody.reply_text || claimsArrangement(intentBody.reply_text)) {
          intentBody.reply_text = "对不起呀，这项服务本酒店暂时不方便提供。还有别的需要，您随时告诉我。";
          input.onReplyDelta?.(intentBody.reply_text);
        }
      } else if (coverage === "unlisted") {
        // 本店没登记过：礼貌告知 + 转达给经理，并生成一条把事情说明白的任务
        route = "relay";
        relayTask = true;
      } else if (route === "chitchat" && claimsArrangement(intentBody.reply_text)) {
        // 模型嘴上说“已安排”却判成闲聊：绝不能只说不办，升级成转达并生成任务
        this.logger.warn(`chitchat reply claims arrangement, upgrade to relay: ${input.text.slice(0, 40)}`);
        route = "relay";
        relayTask = true;
      }
    }

    const roomLabel = await this.roomLabel(roomId);
    const reply =
      intentBody.reply_text ??
      (route === "chitchat"
        ? aiProfile?.kind === AiKind.FRONT_DESK
          ? "您好，我是前台助手。可以问我酒店设施、餐饮、交通等介绍。"
          : "我在呢。"
        : route === "room_service"
          ? "好的，我这就安排，并通知经理。"
          : "好的，我帮您转告经理，有回复马上告诉您。");

    if (!intentBody.reply_text) input.onReplyDelta?.(reply);
    intentBody.reply_text = reply;

    if (route === "chitchat") {
      const persisted = await this.persistGuestTurn(actor, input, reply, roomId);
      return {
        stage: "chitchat" as const,
        safety: { hit: false },
        intent: intentBody,
        route,
        draft: null,
        knowledge: null,
        notify: null,
        stay_id: persisted?.stay_id ?? stayCtx?.stay_id ?? null,
        conversation_id: persisted?.conversation_id ?? input.conversation_id ?? null,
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
        room_id: roomId,
        stay_id: stayCtx?.stay_id ?? null,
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
      const persisted = await this.persistGuestTurn(actor, input, reply, roomId);
      return {
        stage: "room_service" as const,
        safety: { hit: false },
        intent: intentBody,
        route,
        draft: confirmed.draft,
        task_id: confirmed.task_id,
        knowledge: null,
        notify,
        stay_id: persisted?.stay_id ?? stayCtx?.stay_id ?? null,
        conversation_id: persisted?.conversation_id ?? input.conversation_id ?? null,
        timing: {
          total_ms: Date.now() - totalStarted,
          intent_source: intentTiming.source,
          intent_ms: intentTiming.ms,
          first_reply_ms: intentTiming.first_reply_ms,
        },
      };
    }

    // 本店没登记的服务：先生成一条任务，把客人要什么、为什么需要确认说明白
    let relayDraft: Awaited<ReturnType<TaskDraftService["confirm"]>> | null = null;
    if (relayTask) {
      const what = staff_summary ?? input.text;
      try {
        const draft = await this.drafts.createDraft({
          hotel_id: input.hotel_id,
          branch_id: input.branch_id,
          service_code: "guest_service",
          slots: {
            guest_text: input.text,
            summary: `本店未登记该服务，请确认能否提供并回复客人：${what}`,
            unlisted_service: true,
            ...(roomLabel ? { room_label: roomLabel } : {}),
          },
          conversation_id: input.conversation_id,
          message_id: input.message_id,
          room_id: roomId,
          stay_id: stayCtx?.stay_id ?? null,
        });
        relayDraft = await this.drafts.confirm(actor, draft.id);
      } catch (error) {
        this.logger.warn(
          `relay task create failed: ${error instanceof Error ? error.message : "unknown"}`,
        );
      }
    }

    let notify = null as Awaited<ReturnType<StaffBridgeService["notifyManager"]>> | null;
    try {
      notify = await this.staffBridge.notifyManager(actor, {
        branch_id: input.branch_id,
        kind: "relay",
        guest_text: input.text,
        summary: relayTask ? `本店未登记该服务：${staff_summary ?? input.text}` : (staff_summary ?? input.text),
        task_id: relayDraft?.task_id ?? null,
        room_label: roomLabel,
      });
    } catch (error) {
      this.logger.warn(
        `relay notify failed: ${error instanceof Error ? error.message : "unknown"}`,
      );
      intentBody.reply_text = "我暂时联系不上经理，请稍后再试，或直接联系前台。";
      input.onReplyDelta?.(intentBody.reply_text);
    }

    const persisted = await this.persistGuestTurn(
      actor,
      input,
      intentBody.reply_text ?? reply,
      roomId,
    );
    return {
      stage: "relay" as const,
      safety: { hit: false },
      intent: coverage ? { ...intentBody, coverage } : intentBody,
      route,
      draft: relayDraft?.draft ?? null,
      task_id: relayDraft?.task_id ?? null,
      knowledge: null,
      notify,
      stay_id: persisted?.stay_id ?? stayCtx?.stay_id ?? null,
      conversation_id: persisted?.conversation_id ?? input.conversation_id ?? null,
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

  listGuestHistory(
    actor: AuthPrincipal,
    query: { room_id?: string | null; stay_id?: string | null; limit?: number },
  ) {
    return this.guestStayChat.listActiveHistory(actor, query);
  }

  async resolveAiProfile(actor: AuthPrincipal) {
    if (actor.role !== AccountRole.AI) return null;
    const contact = await this.prisma.contact.findFirst({
      where: { accountId: actor.account_id, aiInstanceId: { not: null } },
      select: { aiInstanceId: true },
    });
    let instance:
      | {
          id: string;
          kind: string;
          displayName: string;
          roomId: string | null;
          voiceSpeaker: string | null;
          branchId: string;
          hotelId: string;
          serviceOpen: boolean;
          avatarId: string | null;
        }
      | null = null;
    if (contact?.aiInstanceId) {
      instance = await this.prisma.aIInstance.findUnique({
        where: { id: contact.aiInstanceId },
        select: {
          id: true,
          kind: true,
          displayName: true,
          roomId: true,
          voiceSpeaker: true,
          branchId: true,
          hotelId: true,
          serviceOpen: true,
          avatarId: true,
        },
      });
    }
    if (!instance) {
      const account = await this.prisma.account.findUnique({
        where: { id: actor.account_id },
        select: { displayName: true, hotelId: true, branchId: true },
      });
      if (!account?.hotelId) return null;
      instance = await this.prisma.aIInstance.findFirst({
        where: {
          hotelId: account.hotelId,
          branchId: account.branchId ?? undefined,
          displayName: account.displayName,
          status: "active",
        },
        orderBy: { updatedAt: "desc" },
        select: {
          id: true,
          kind: true,
          displayName: true,
          roomId: true,
          voiceSpeaker: true,
          branchId: true,
          hotelId: true,
          serviceOpen: true,
          avatarId: true,
        },
      });
    }
    if (!instance) return null;
    const kind = instance.kind || AiKind.ROOM;
    const stayOpen = kind === AiKind.ROOM ? Boolean(instance.serviceOpen) : true;
    return {
      ai_instance_id: instance.id,
      kind,
      display_name: instance.displayName,
      room_id: instance.roomId,
      voice_speaker: instance.voiceSpeaker,
      branch_id: instance.branchId,
      hotel_id: instance.hotelId,
      stay_open: stayOpen,
      avatar_id: instance.avatarId,
    };
  }

  private async persistGuestTurn(
    actor: AuthPrincipal,
    input: {
      hotel_id: string;
      branch_id: string;
      text: string;
      client_message_id?: string;
      room_id?: string | null;
    },
    aiReply: string,
    roomId: string | null,
  ) {
    try {
      return await this.guestStayChat.persistTurn(actor, {
        hotel_id: input.hotel_id,
        branch_id: input.branch_id,
        room_id: roomId,
        guest_text: input.text,
        ai_reply: aiReply,
        client_message_id: input.client_message_id,
      });
    } catch (error) {
      this.logger.warn(
        `guest stay chat persist failed: ${error instanceof Error ? error.message : "unknown"}`,
      );
      return null;
    }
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
