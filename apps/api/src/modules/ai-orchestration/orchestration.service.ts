import { Injectable, Logger } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, AiKind } from "@hotel/domain";
import { PrismaService } from "../../prisma/prisma.service";
import { HotelKnowledgeService } from "../hotel-knowledge/hotel-knowledge.service";
import { ServicePolicyService, type BranchPolicy } from "../service-policy/service-policy.service";
import { GuestStayChatService } from "./guest-stay-chat.service";
import { IntentPipeline } from "./intent.pipeline";
import { SafetyService } from "./safety/safety.service";
import { StaffBridgeService } from "./staff-bridge.service";
import { TaskDraftService } from "./task-draft/task-draft.service";
import { LlmService } from "../llm/llm.service";
import type { LlmUsageContext } from "../llm/llm-usage";
import { isAiDailyTokenLimitError } from "../token-usage/token-limit.service";
import { formatHotelClock, safeBranchTimeZone } from "../../common/timezone";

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
    private readonly hotelKnowledge: HotelKnowledgeService,
    private readonly llm: LlmService,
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

    const persistGuestNow = async () => {
      try {
        await this.guestStayChat.persistGuestUtterance(actor, {
          hotel_id: input.hotel_id,
          branch_id: input.branch_id,
          room_id: roomId,
          guest_text: input.text,
          client_message_id: input.client_message_id,
        });
      } catch (error) {
        this.logger.warn(
          `guest utterance persist failed: ${error instanceof Error ? error.message : "unknown"}`,
        );
      }
    };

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

    // 同一账号另一登录端要立刻看到这句话，先落客人气泡再跑模型
    await persistGuestNow();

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

    const knowledgeContext =
      aiProfile?.kind === AiKind.BROADCAST
        ? ""
        : await this.hotelKnowledge.promptForBranch(input.hotel_id, input.branch_id).catch((error: unknown) => {
            this.logger.warn(
              `load hotel knowledge failed: ${error instanceof Error ? error.message : "unknown"}`,
            );
            return "";
          });
    const branchClock = await this.prisma.hotelBranch
      .findUnique({
        where: { id: input.branch_id },
        select: { timezone: true },
      })
      .catch((error: unknown) => {
        this.logger.warn(`load branch timezone failed: ${error instanceof Error ? error.message : "unknown"}`);
        return null;
      });
    const branchTimeZone = safeBranchTimeZone(branchClock?.timezone);
    const clockLine = `当前时间（酒店当地时间，${branchTimeZone}）：${formatHotelClock(new Date(), branchTimeZone)}`;
    const policyContext =
      aiProfile?.kind === AiKind.FRONT_DESK || aiProfile?.kind === AiKind.BROADCAST
        ? clockLine
        : this.policies.buildPromptContext(policy, new Date(), branchTimeZone);
    const modelContext = [policyContext, knowledgeContext].filter(Boolean).join("\n\n");
    const usageBase = this.usageContext(actor, input, aiProfile, "guest_chat");
    let intent: Awaited<ReturnType<IntentPipeline["recognize"]>>;
    try {
      intent = await this.intent.recognize({
        hotel_id: input.hotel_id,
        text: input.text,
        prior_slots: input.prior_slots,
        ...(modelContext ? { policy_context: modelContext } : {}),
        onReplyDelta: input.onReplyDelta,
        usage: usageBase,
      });
    } catch (error) {
      if (!isAiDailyTokenLimitError(error)) throw error;
      const deny = "今日智能服务额度已用完，请联系前台工作人员。";
      input.onReplyDelta?.(deny);
      const persistedLimit = await this.persistGuestTurn(actor, input, deny, roomId);
      return {
        stage: "chitchat" as const,
        safety: { hit: false },
        intent: { reply_text: deny },
        route: "chitchat",
        draft: null,
        knowledge: null,
        notify: null,
        stay_id: persistedLimit?.stay_id ?? stayCtx?.stay_id ?? null,
        conversation_id: persistedLimit?.conversation_id ?? input.conversation_id ?? null,
        timing: { total_ms: Date.now() - totalStarted, intent_source: "daily_token_limit" },
      };
    }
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
    // unlisted：本店没登记，直接出任务。promised：回复已经说出口，再由模型判断要不要工作人员接手。
    let relayKind: "unlisted" | "promised" | null = null;
    if (aiProfile?.kind !== AiKind.FRONT_DESK) {
      if (coverage === "forbidden") {
        // 明令禁止：礼貌回绝，不通知、不下任务。回复若仍在承诺去办，换成回绝。
        route = "chitchat";
        const promised = await this.replyPromisesStaff(input.text, intentBody.reply_text, {
          ...usageBase,
          purpose: "staff_judge",
        });
        if (!intentBody.reply_text || promised) {
          intentBody.reply_text = "对不起呀，这项服务本酒店暂时不方便提供。还有别的需要，您随时告诉我。";
          input.onReplyDelta?.(intentBody.reply_text);
        }
      } else if (coverage === "unlisted") {
        // 本店没登记过：礼貌告知 + 转达给经理，并生成一条把事情说明白的任务
        route = "relay";
        relayKind = "unlisted";
      } else if (route !== "room_service") {
        // 第二道：客房服务和未登记已经会出任务，这里不再打关键字。
        // 闲聊或只转达时，用同一次对话接入点看这句回复算不算承诺工作人员接手。
        const promised = await this.replyPromisesStaff(input.text, intentBody.reply_text, {
          ...usageBase,
          purpose: "staff_judge",
        });
        if (promised) {
          if (route !== "relay") {
            this.logger.warn(`reply promises staff follow-up, upgrade to relay: ${input.text.slice(0, 40)}`);
          }
          route = "relay";
          relayKind = "promised";
        }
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

    // 传话任务：未登记的服务，或回复里已经答应帮客人去问工作人员
    let relayDraft: Awaited<ReturnType<TaskDraftService["confirm"]>> | null = null;
    if (relayKind) {
      const what = staff_summary ?? input.text;
      const summary =
        relayKind === "unlisted"
          ? `本店未登记该服务，请确认能否提供并回复客人：${what}`
          : `请工作人员确认并回复客人：${what}`;
      try {
        const draft = await this.drafts.createDraft({
          hotel_id: input.hotel_id,
          branch_id: input.branch_id,
          service_code: "guest_service",
          slots: {
            guest_text: input.text,
            summary,
            ...(relayKind === "unlisted" ? { unlisted_service: true } : {}),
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
        summary:
          relayKind === "unlisted"
            ? `本店未登记该服务：${staff_summary ?? input.text}`
            : relayKind === "promised"
              ? `请工作人员确认并回复客人：${staff_summary ?? input.text}`
              : (staff_summary ?? input.text),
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

  /**
   * 第二道保险：回复已经生成之后，用同一对话接入点判断这句话是否承诺工作人员接手。
   * 判断失败或超时不当成要办，避免误出任务。空回复不打模型。
   */
  private usageContext(
    actor: AuthPrincipal,
    input: { hotel_id: string; branch_id: string },
    aiProfile: { ai_instance_id: string; kind: string; display_name: string } | null,
    purpose: LlmUsageContext["purpose"],
  ): LlmUsageContext {
    return {
      hotelOwnerId: actor.hotel_owner_id,
      hotelId: input.hotel_id,
      branchId: input.branch_id,
      aiInstanceId: aiProfile?.ai_instance_id ?? null,
      aiKind: aiProfile?.kind ?? null,
      aiDisplayName: aiProfile?.display_name ?? null,
      purpose,
    };
  }

  private async replyPromisesStaff(
    guestText: string,
    reply: string | undefined,
    usage?: LlmUsageContext,
  ): Promise<boolean> {
    const spoken = reply?.trim();
    if (!spoken) return false;
    const started = Date.now();
    try {
      const task = await this.llm.replyNeedsStaffTask({ guestText, reply: spoken, usage });
      this.logger.log(`staff-judge task=${task} ms=${Date.now() - started}`);
      return task;
    } catch (error) {
      this.logger.warn(
        `staff-judge failed ms=${Date.now() - started} err=${error instanceof Error ? error.message : "unknown"}`,
      );
      return false;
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
