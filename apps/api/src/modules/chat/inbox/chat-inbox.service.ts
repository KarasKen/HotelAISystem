import { Injectable } from "@nestjs/common";
import type { Account, AIInstance, HotelBranch, Prisma } from "@prisma/client";
import type { AuthPrincipal } from "@hotel/contracts";
import {
  AccountRole,
  AccountStatus,
  ConversationArchiveStatus,
  ErrorReasonCode,
  TaskArchiveStatus,
  TaskStatus,
} from "@hotel/domain";
import { PersistenceError } from "../../../common/persistence/errors";
import { PrismaService } from "../../../prisma/prisma.service";
import { ChatConversationsService } from "../conversations/chat-conversations.service";
import { TranslateService } from "../../translate/translate.service";
import { groupHistorySince, visibleLastMessage } from "../history-visibility";
import { isAccountOnline } from "../../auth/account-presence";

/**
 * 列表预览要翻的那一句。AI 通知是多行固定格式，前端只显示其中「摘要：」一行，
 * 所以只翻摘要，免得每次都翻整段；其余会话翻最后一条消息。
 */
function previewSource(session: { kind: string; role: string; last_message: string }): string {
  const raw = session.last_message ?? "";
  if (session.kind !== "ai" && session.role !== "ai") return raw;
  for (const line of raw.split(/\r?\n/)) {
    const matched = line.trim().match(/^摘要[：:]\s*(.+)$/);
    if (matched?.[1]) return matched[1].trim();
  }
  return raw;
}

const HUMAN_ROLES = [
  AccountRole.HOTEL_OWNER,
  AccountRole.HOTEL_VP,
  AccountRole.BRANCH_ADMIN,
  AccountRole.STAFF,
  AccountRole.FRONT_DESK,
];
const OPEN_TASK_STATUSES = [
  TaskStatus.PENDING_CONFIRM,
  TaskStatus.PENDING_ACCEPT,
  TaskStatus.IN_SERVICE,
  TaskStatus.MANUAL_HANDLE,
  TaskStatus.PENDING_REVIEW,
];

type Person = {
  person_id: string;
  kind: "account" | "ai";
  account_id: string | null;
  ai_instance_id: string | null;
  ai_kind: string | null;
  /** 客房 AI：是否已开放住次（未开放时头像灰显、不可连模型） */
  stay_open: boolean | null;
  display_name: string;
  /** 头像（ai_avatars.id）；没有则为 null，界面回落到文字头像 */
  avatar_id: string | null;
  role: string;
  branch_id: string | null;
  branch_name: string | null;
  created_by_admin_id: string | null;
  unread_count: number;
  /** 对应登录账号当前是否在线。没有账号的 AI 实例视为不在线。 */
  online: boolean;
};

@Injectable()
export class ChatInboxService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly conversations: ChatConversationsService,
    private readonly translate: TranslateService,
  ) {}

  async inbox(actor: AuthPrincipal) {
    this.assertHotelActor(actor);
    await this.ensureGroups(actor);
    const people = await this.listPeople(actor);
    const branches = await this.listBranches(actor);
    const sessions = await this.listSessions(actor, people);
    const peopleWithUnread = this.attachPeopleUnread(people, sessions);
    // AI 会话预览按看的人的界面语言显示；真人聊天预览保留原语言
    const previewSources = sessions.map((session) => previewSource(session));
    const aiIndexes = sessions
      .map((session, i) => (session.kind === "ai" || session.role === "ai" ? i : -1))
      .filter((i) => i >= 0);
    const aiPreviews = await this.translate.many(
      aiIndexes.map((i) => previewSources[i] ?? ""),
      this.translate.usageFor(actor),
    );
    sessions.forEach((session, i) => {
      const aiAt = aiIndexes.indexOf(i);
      session.last_message = (aiAt >= 0 ? aiPreviews[aiAt] : previewSources[i]) ?? session.last_message;
    });
    return { people: peopleWithUnread, branches, sessions };
  }

  private attachPeopleUnread(people: Person[], sessions: Array<{
    peer_account_id: string | null;
    peer_ai_instance_id: string | null;
    unread_count: number;
  }>) {
    return people.map((person) => {
      const hit = sessions.find((session) => {
        if (person.ai_instance_id && session.peer_ai_instance_id === person.ai_instance_id) return true;
        if (person.account_id && session.peer_account_id === person.account_id) return true;
        return false;
      });
      return { ...person, unread_count: hit?.unread_count ?? 0 };
    });
  }

  async openDirect(
    actor: AuthPrincipal,
    input: { peer_account_id?: string; peer_ai_instance_id?: string },
  ) {
    this.assertHotelActor(actor);
    const people = await this.listPeople(actor);
    const peer = people.find((person) => {
      if (input.peer_ai_instance_id && person.ai_instance_id === input.peer_ai_instance_id) return true;
      if (input.peer_account_id && person.account_id === input.peer_account_id) return true;
      return false;
    });
    if (!peer) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "不能打开这个联系人");
    }

    const isAi = peer.role === AccountRole.AI || Boolean(peer.ai_instance_id && !peer.account_id);
    const peerAccountId = peer.account_id;
    const branchId = await this.resolveBranchId(actor, peer.branch_id);
    const hotelId = actor.hotel_id;
    if (!hotelId || !actor.hotel_owner_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "当前账号没有酒店范围");
    }

    // 前台真人：与同分区经理共用 AI 会话（同一数据 + 同一发送权）
    if (actor.role === AccountRole.FRONT_DESK && isAi && peer.ai_instance_id) {
      return this.openFrontDeskSharedAi(actor, peer, hotelId, branchId);
    }

    const peerKey = this.directKey(actor.account_id, peerAccountId, peer.ai_instance_id);

    let conversation = await this.prisma.conversation.findFirst({
      where: { hotelId, peerKey, archiveStatus: ConversationArchiveStatus.ACTIVE },
      include: { members: true, messages: { take: 1, orderBy: { createdAt: "desc" } } },
    });
    if (!conversation && peerAccountId) {
      conversation = await this.prisma.conversation.findFirst({
        where: {
          hotelId,
          archiveStatus: ConversationArchiveStatus.ACTIVE,
          type: isAi ? "ai_staff" : "staff_staff",
          members: { some: { accountId: actor.account_id } },
          AND: [{ members: { some: { accountId: peerAccountId } } }],
        },
        include: { members: true, messages: { take: 1, orderBy: { createdAt: "desc" } } },
      });
    }
    const roomClosed =
      isAi && (peer.ai_kind ?? "room") === "room" && peer.stay_open === false;

    // 未开放：活跃侧若还留着上住正文，重新归档，只留空壳给「下达开放」
    if (roomClosed && conversation && conversation.messages.length > 0) {
      await this.prisma.conversation.update({
        where: { id: conversation.id },
        data: {
          archiveStatus: ConversationArchiveStatus.RECYCLED,
          recycledAt: new Date(),
        },
      });
      conversation = null;
    }

    if (!conversation) {
      const staffReadsAi = actor.role === AccountRole.STAFF && isAi;
      conversation = await this.prisma.$transaction(async (tx) => {
        const created = await tx.conversation.create({
          data: {
            hotelOwnerId: actor.hotel_owner_id!,
            hotelId,
            branchId,
            type: isAi ? "ai_staff" : "staff_staff",
            peerKey,
            createdByAdminId: null,
          },
        });
        await tx.conversationMember.create({
          data: {
            conversationId: created.id,
            accountId: actor.account_id,
            canSend: !staffReadsAi,
            unreadCount: 0,
          },
        });
        if (peerAccountId && peerAccountId !== actor.account_id) {
          await tx.conversationMember.create({
            data: {
              conversationId: created.id,
              accountId: peerAccountId,
              canSend: true,
              unreadCount: 0,
            },
          });
        }
        return tx.conversation.findUniqueOrThrow({
          where: { id: created.id },
          include: { members: true, messages: { take: 1, orderBy: { createdAt: "desc" } } },
        });
      });
    } else {
      await this.ensureMember(
        conversation.id,
        actor.account_id,
        !(actor.role === AccountRole.STAFF && isAi),
      );
      if (peerAccountId) await this.ensureMember(conversation.id, peerAccountId, true);
      if (!conversation.peerKey) {
        await this.prisma.conversation.update({
          where: { id: conversation.id },
          data: { peerKey },
        });
      }
    }

    if (!conversation) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "会话不存在");
    }

    const me = await this.prisma.conversationMember.findUnique({
      where: { conversationId_accountId: { conversationId: conversation.id, accountId: actor.account_id } },
    });
    const tasks = peer.ai_instance_id ? await this.tasksForAi(actor, peer.ai_instance_id) : [];
    return {
      conversation_id: conversation.id,
      title: peer.display_name,
      peer_avatar_id: peer.avatar_id,
      role: peer.role,
      kind: isAi ? "ai" : "direct",
      can_send: me?.canSend ?? false,
      peer_account_id: peer.account_id,
      peer_ai_instance_id: peer.ai_instance_id,
      ai_kind: peer.ai_kind,
      stay_open: peer.stay_open ?? null,
      branch_name: peer.branch_name,
      tasks,
    };
  }

  async context(actor: AuthPrincipal, conversationId: string) {
    const conv = await this.conversations.requireMember(actor, conversationId);
    // 前台在 AI 会话中与经理同权：纠正历史只读成员位
    if (
      actor.role === AccountRole.FRONT_DESK &&
      (conv.type === "ai_staff" || conv.peerKey?.startsWith("ai:"))
    ) {
      await this.ensureMember(conversationId, actor.account_id, true);
    }
    const members = await this.prisma.conversationMember.findMany({
      where: { conversationId },
      include: { account: true },
    });
    const me = members.find((member) => member.accountId === actor.account_id);
    const peer = members.find((member) => member.accountId !== actor.account_id)?.account;
    const groupTitle = this.groupTitle(conv.type, null);
    let title = groupTitle;
    let role = "group";
    let kind = conv.type.startsWith("group_") ? "group" : "direct";
    let aiInstanceId: string | null = null;
    let aiKind: string | null = null;
    let stayOpen: boolean | null = null;
    let peerAvatarId: string | null = peer?.avatarId ?? null;
    if (conv.peerKey?.startsWith("ai:")) {
      aiInstanceId = conv.peerKey.split(":")[1] ?? null;
      kind = "ai";
    }
    if (kind !== "group") {
      title = peer?.displayName ?? "会话";
      role = peer?.role ?? (kind === "ai" ? AccountRole.AI : "direct");
      if (!aiInstanceId && peer?.role === AccountRole.AI) {
        const matched = await this.prisma.aIInstance.findFirst({
          where: {
            hotelId: conv.hotelId,
            branchId: peer.branchId ?? conv.branchId,
            displayName: peer.displayName,
            status: AccountStatus.ACTIVE,
          },
          orderBy: { updatedAt: "desc" },
        });
        if (matched) {
          aiInstanceId = matched.id;
          aiKind = matched.kind;
          peerAvatarId = peerAvatarId ?? matched.avatarId ?? null;
          kind = "ai";
          role = AccountRole.AI;
          stayOpen = (matched.kind || "room") === "room" ? matched.serviceOpen : true;
        }
      }
      if (aiInstanceId) {
        const ai = await this.prisma.aIInstance.findUnique({ where: { id: aiInstanceId } });
        if (ai) {
          title = ai.displayName;
          peerAvatarId = peerAvatarId ?? ai.avatarId ?? null;
          role = AccountRole.AI;
          kind = "ai";
          aiKind = ai.kind;
          stayOpen = (ai.kind || "room") === "room" ? ai.serviceOpen : true;
        }
      }
    } else if (conv.type === "group_branch") {
      const branch = await this.prisma.hotelBranch.findUnique({ where: { id: conv.branchId } });
      title = `${branch?.displayName ?? "分店"} · 分店群`;
    }
    const tasks = aiInstanceId ? await this.tasksForAi(actor, aiInstanceId) : [];
    const frontDeskCanSendAi =
      actor.role === AccountRole.FRONT_DESK &&
      (kind === "ai" || conv.type === "ai_staff");
    return {
      conversation_id: conv.id,
      title,
      role,
      kind,
      can_send:
        me?.canSend ??
        (frontDeskCanSendAi ||
          actor.role === AccountRole.HOTEL_OWNER ||
          actor.role === AccountRole.HOTEL_VP),
      peer_account_id: peer?.id ?? null,
      peer_avatar_id: peerAvatarId,
      peer_ai_instance_id: aiInstanceId,
      ai_kind: aiKind,
      stay_open: stayOpen,
      member_names: members
        .filter((member) => member.account.role !== AccountRole.AI)
        .map((member) => member.account.displayName),
      tasks,
    };
  }

  private async listSessions(actor: AuthPrincipal, people: Person[]) {
    const conversations = await this.prisma.conversation.findMany({
      where: {
        archiveStatus: ConversationArchiveStatus.ACTIVE,
        hotelOwnerId: actor.hotel_owner_id ?? undefined,
        ...(actor.role === AccountRole.HOTEL_OWNER
          ? {
              OR: [
                { members: { some: { accountId: actor.account_id } } },
                { type: { startsWith: "group_" } },
              ],
            }
          : { members: { some: { accountId: actor.account_id } } }),
      },
      include: {
        members: { include: { account: true } },
        messages: { orderBy: { createdAt: "desc" }, take: 1 },
        branch: true,
      },
      orderBy: [{ lastMessageAt: "desc" }, { createdAt: "desc" }],
      take: 300,
    });

    const openTasks = await this.visibleOpenTasks(actor);
    const pinned = new Map<
      string,
      { count: number; latest: Date; preview: string }
    >();
    for (const task of openTasks) {
      if (!task.sourceAiInstanceId) continue;
      const preview = this.taskPreviewLine(task);
      const current = pinned.get(task.sourceAiInstanceId);
      if (!current) {
        pinned.set(task.sourceAiInstanceId, {
          count: 1,
          latest: task.updatedAt,
          preview,
        });
      } else {
        current.count += 1;
        if (task.updatedAt > current.latest) {
          current.latest = task.updatedAt;
          current.preview = preview;
        }
      }
    }

    const notifyByAi = actor.hotel_id
      ? await this.latestAiNotifyByInstance(actor.hotel_id)
      : new Map<string, string>();

    const sessions = [];
    const seenAi = new Set<string>();

    for (const person of people) {
      if (!person.ai_instance_id || !pinned.has(person.ai_instance_id)) continue;
      // 灰显（未开放）客房 AI：不进消息列表置顶，等同退房后
      if (person.ai_kind === "room" && person.stay_open === false) continue;
      seenAi.add(person.ai_instance_id);
      const pin = pinned.get(person.ai_instance_id)!;
      const existing = conversations.find((conv) => {
        if (actor.role === AccountRole.FRONT_DESK && person.ai_instance_id) {
          // 前台看经理共享会话，不认自己的历史独立副本
          if (this.isLegacyFrontDeskAiPeerKey(conv.peerKey, actor.account_id)) return false;
          return (
            Boolean(conv.peerKey?.startsWith(`ai:${person.ai_instance_id}:`)) &&
            conv.members.some((member) => member.accountId === actor.account_id)
          );
        }
        return (
          conv.peerKey ===
            this.directKey(actor.account_id, person.account_id, person.ai_instance_id) ||
          (Boolean(person.account_id) &&
            conv.members.some((member) => member.accountId === person.account_id) &&
            conv.members.some((member) => member.accountId === actor.account_id) &&
            conv.type === "ai_staff")
        );
      });
      const me = existing?.members.find((member) => member.accountId === actor.account_id);
      const messageBody = existing?.messages[0]?.body?.trim() || "";
      const sharedNotify = person.ai_instance_id
        ? notifyByAi.get(person.ai_instance_id)
        : undefined;
      sessions.push({
        session_key: `ai:${person.ai_instance_id}`,
        kind: "ai",
        conversation_id: existing?.id ?? null,
        title: person.display_name,
        avatar_id: person.avatar_id,
        subtitle: person.branch_name ?? "AI",
        role: AccountRole.AI,
        unread_count: me?.unreadCount ?? 0,
        pinned: true,
        // 本人会话已有正文就用正文；缺通知时用同一 AI 在其他账号里的全文
        last_message: this.preferSharedAiNotify(messageBody, sharedNotify, pin.preview),
        last_message_at: (existing?.lastMessageAt ?? pin.latest).toISOString(),
        peer_account_id: person.account_id,
        peer_ai_instance_id: person.ai_instance_id,
        ai_kind: person.ai_kind,
        stay_open: person.stay_open,
        online: person.online,
        branch_id: person.branch_id,
        branch_name: person.branch_name,
        open_task_count: pin.count,
        can_send: actor.role !== AccountRole.STAFF,
      });
    }

    for (const conv of conversations) {
      const isGroup = conv.type.startsWith("group_");
      if (!isGroup && !conv.messages.length && !conv.peerKey) continue;
      // 前台历史独立 AI 副本不再进列表
      if (
        actor.role === AccountRole.FRONT_DESK &&
        this.isLegacyFrontDeskAiPeerKey(conv.peerKey, actor.account_id)
      ) {
        continue;
      }
      const me = conv.members.find((member) => member.accountId === actor.account_id);
      const since = groupHistorySince({ conversationType: conv.type, joinedAt: me?.joinedAt });
      const lastVisible = visibleLastMessage(conv.messages[0], since);
      const peerMember = conv.members.find((member) => member.accountId !== actor.account_id);
      const peerPerson = people.find((person) => person.account_id && person.account_id === peerMember?.accountId);
      if (peerPerson?.ai_instance_id && seenAi.has(peerPerson.ai_instance_id)) continue;
      if (conv.peerKey?.startsWith("ai:")) {
        const aiId = conv.peerKey.split(":")[1];
        if (aiId && seenAi.has(aiId)) continue;
        const closedPeer = people.find(
          (person) => person.ai_instance_id === aiId && person.ai_kind === "room" && person.stay_open === false,
        );
        if (closedPeer) continue;
      }
      if (
        peerPerson?.ai_kind === "room" &&
        peerPerson.stay_open === false &&
        (peerPerson.role === AccountRole.AI || conv.type === "ai_staff")
      ) {
        continue;
      }
      if (!isGroup && !conv.lastMessageAt && !conv.messages.length) continue;

      let title = peerPerson?.display_name ?? peerMember?.account.displayName ?? "会话";
      let role = peerPerson?.role ?? peerMember?.account.role ?? "direct";
      let kind = "direct";
      if (isGroup) {
        kind = "group";
        role = "group";
        title = this.groupTitle(conv.type, conv.branch?.displayName ?? null);
      } else if (role === AccountRole.AI || conv.type === "ai_staff") {
        kind = "ai";
      }

      sessions.push({
        session_key: conv.id,
        kind,
        conversation_id: conv.id,
        title,
        avatar_id: isGroup ? null : (peerPerson?.avatar_id ?? peerMember?.account.avatarId ?? null),
        subtitle: isGroup ? "人员沟通" : (peerPerson?.branch_name ?? ""),
        role,
        unread_count: me?.unreadCount ?? 0,
        pinned: false,
        last_message: lastVisible?.body ?? (isGroup ? "群聊" : "暂无消息"),
        last_message_at: (
          lastVisible?.createdAt ??
          (isGroup && me?.joinedAt ? me.joinedAt : null) ??
          conv.lastMessageAt ??
          conv.createdAt
        ).toISOString(),
        peer_account_id: peerPerson?.account_id ?? peerMember?.accountId ?? null,
        peer_ai_instance_id: peerPerson?.ai_instance_id ?? null,
        ai_kind: peerPerson?.ai_kind ?? null,
        stay_open: peerPerson?.stay_open ?? null,
        online: isGroup ? null : (peerPerson?.online ?? isAccountOnline(peerMember?.account.lastSeenAt)),
        branch_id: conv.branchId,
        branch_name: conv.branch?.displayName ?? null,
        open_task_count: 0,
        can_send: me?.canSend ?? false,
      });
    }

    sessions.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.last_message_at.localeCompare(a.last_message_at);
    });
    return sessions;
  }

  private async listPeople(actor: AuthPrincipal): Promise<Person[]> {
    if (!actor.hotel_owner_id || !actor.hotel_id) return [];
    const accounts = await this.prisma.account.findMany({
      where: {
        hotelOwnerId: actor.hotel_owner_id,
        hotelId: actor.hotel_id,
        status: AccountStatus.ACTIVE,
      },
      include: { branch: true },
      orderBy: { displayName: "asc" },
    });
    const instances = await this.prisma.aIInstance.findMany({
      where: { hotelOwnerId: actor.hotel_owner_id, hotelId: actor.hotel_id, status: AccountStatus.ACTIVE },
      include: { branch: true },
    });
    const stayOpenFor = (
      kind: string | null | undefined,
      serviceOpen: boolean | undefined,
    ) => {
      if ((kind || "room") !== "room") return true;
      return Boolean(serviceOpen);
    };

    const people: Person[] = [];
    const usedInstances = new Set<string>();
    for (const account of accounts) {
      if (account.id === actor.account_id) {
        if (account.role === AccountRole.AI) {
          const own = instances.find((item) => item.branchId === account.branchId && item.displayName === account.displayName);
          if (own) usedInstances.add(own.id);
        }
        continue;
      }
      if (account.role === AccountRole.GUEST) continue;
      if (!this.canSeeAccount(actor, account)) continue;
      let aiInstanceId: string | null = null;
      if (account.role === AccountRole.AI) {
        const match = instances.find((item) => item.branchId === account.branchId && item.displayName === account.displayName);
        if (match) {
          aiInstanceId = match.id;
          usedInstances.add(match.id);
        }
      }
      const matched = aiInstanceId
        ? instances.find((item) => item.id === aiInstanceId)
        : null;
      const aiKind = matched?.kind ?? (account.role === AccountRole.AI ? "room" : null);
      people.push({
        person_id: account.id,
        kind: account.role === AccountRole.AI ? "ai" : "account",
        account_id: account.id,
        ai_instance_id: aiInstanceId,
        ai_kind: aiKind,
        stay_open:
          account.role === AccountRole.AI
            ? stayOpenFor(aiKind, matched?.serviceOpen)
            : null,
        display_name: account.displayName,
        avatar_id: account.avatarId ?? matched?.avatarId ?? null,
        role: account.role,
        branch_id: account.branchId,
        branch_name: account.branch?.displayName ?? null,
        created_by_admin_id: account.createdByAdminId,
        unread_count: 0,
        online: isAccountOnline(account.lastSeenAt),
      });
    }

    for (const instance of instances) {
      if (usedInstances.has(instance.id)) continue;
      if (!this.canSeeAi(actor, instance)) continue;
      people.push({
        person_id: instance.id,
        kind: "ai",
        account_id: null,
        ai_instance_id: instance.id,
        ai_kind: instance.kind,
        stay_open: stayOpenFor(instance.kind, instance.serviceOpen),
        display_name: instance.displayName,
        avatar_id: instance.avatarId ?? null,
        role: AccountRole.AI,
        branch_id: instance.branchId,
        branch_name: instance.branch?.displayName ?? null,
        created_by_admin_id: instance.createdByAdminId,
        unread_count: 0,
        online: false,
      });
    }
    return people;
  }

  private canSeeAccount(actor: AuthPrincipal, account: Account): boolean {
    if (actor.role === AccountRole.HOTEL_OWNER) return account.hotelOwnerId === actor.hotel_owner_id;
    if (actor.role === AccountRole.HOTEL_VP) {
      if (account.hotelOwnerId !== actor.hotel_owner_id) return false;
      if (actor.hotel_id && account.hotelId && account.hotelId !== actor.hotel_id) return false;
      // 无下属时也不能空：至少老板 + 平级副总；管辖分店内的经理/员工/前台/AI 另见
      if (account.role === AccountRole.HOTEL_OWNER) return true;
      if (account.role === AccountRole.HOTEL_VP) return account.id !== actor.account_id;
      return Boolean(account.branchId && (actor.managed_branch_ids ?? []).includes(account.branchId));
    }
    if (actor.role === AccountRole.BRANCH_ADMIN) {
      if (account.role === AccountRole.HOTEL_OWNER || account.role === AccountRole.HOTEL_VP) return true;
      if (account.role === AccountRole.BRANCH_ADMIN) return account.hotelId === actor.hotel_id;
      return account.branchId === actor.branch_id && account.createdByAdminId === actor.account_id;
    }
    if (
      actor.role === AccountRole.STAFF ||
      actor.role === AccountRole.FRONT_DESK ||
      actor.role === AccountRole.AI
    ) {
      if (account.role === AccountRole.HOTEL_OWNER || account.role === AccountRole.HOTEL_VP) return true;
      if (account.role === AccountRole.BRANCH_ADMIN) return account.branchId === actor.branch_id;
      return account.branchId === actor.branch_id && account.role !== AccountRole.GUEST;
    }
    if (actor.role === AccountRole.GUEST) {
      return account.role === AccountRole.AI && account.branchId === actor.branch_id;
    }
    return false;
  }

  private canSeeAi(actor: AuthPrincipal, instance: AIInstance): boolean {
    if (actor.role === AccountRole.HOTEL_OWNER) return instance.hotelOwnerId === actor.hotel_owner_id;
    if (actor.role === AccountRole.HOTEL_VP) {
      return (
        instance.hotelOwnerId === actor.hotel_owner_id &&
        (actor.managed_branch_ids ?? []).includes(instance.branchId)
      );
    }
    if (actor.role === AccountRole.BRANCH_ADMIN) {
      return instance.branchId === actor.branch_id && instance.createdByAdminId === actor.account_id;
    }
    if (
      actor.role === AccountRole.STAFF ||
      actor.role === AccountRole.FRONT_DESK ||
      actor.role === AccountRole.AI ||
      actor.role === AccountRole.GUEST
    ) {
      return instance.branchId === actor.branch_id;
    }
    return false;
  }

  private async listBranches(actor: AuthPrincipal) {
    if (!actor.hotel_owner_id || !actor.hotel_id) return [];
    const vpIds = actor.managed_branch_ids ?? [];
    const branches = await this.prisma.hotelBranch.findMany({
      where: {
        hotelOwnerId: actor.hotel_owner_id,
        hotelId: actor.hotel_id,
        ...(actor.role === AccountRole.HOTEL_OWNER
          ? {}
          : actor.role === AccountRole.HOTEL_VP
            ? { id: { in: vpIds.length > 0 ? vpIds : ["__none__"] } }
            : { id: actor.branch_id ?? "__none__" }),
      },
      orderBy: { displayName: "asc" },
    });
    return branches.map((branch: HotelBranch) => ({
      branch_id: branch.id,
      display_name: branch.displayName,
    }));
  }

  private async ensureGroups(actor: AuthPrincipal) {
    if (!actor.hotel_owner_id || !actor.hotel_id) return;
    if (actor.role === AccountRole.AI || actor.role === AccountRole.GUEST) return;
    const branches = await this.prisma.hotelBranch.findMany({
      where: { hotelOwnerId: actor.hotel_owner_id, hotelId: actor.hotel_id },
      orderBy: { createdAt: "asc" },
    });
    if (!branches.length) return;
    const humans = await this.prisma.account.findMany({
      where: {
        hotelOwnerId: actor.hotel_owner_id,
        hotelId: actor.hotel_id,
        status: AccountStatus.ACTIVE,
        role: { in: [...HUMAN_ROLES] },
      },
    });
    const anchor = branches[0]!;
    await this.ensureGroup("group_all", actor.hotel_owner_id, actor.hotel_id, anchor.id, humans.map((item) => item.id));
    // 经理群：老板 + 全体副总 + 全体经理
    await this.ensureGroup(
      "group_managers",
      actor.hotel_owner_id,
      actor.hotel_id,
      anchor.id,
      humans
        .filter(
          (item) =>
            item.role === AccountRole.HOTEL_OWNER ||
            item.role === AccountRole.HOTEL_VP ||
            item.role === AccountRole.BRANCH_ADMIN,
        )
        .map((item) => item.id),
    );
    // 副总群：老板 + 全体副总（无下属时通讯录也不空）
    await this.ensureGroup(
      "group_vps",
      actor.hotel_owner_id,
      actor.hotel_id,
      anchor.id,
      humans
        .filter(
          (item) => item.role === AccountRole.HOTEL_OWNER || item.role === AccountRole.HOTEL_VP,
        )
        .map((item) => item.id),
    );
    for (const branch of branches) {
      const members = humans.filter((item) => item.role === AccountRole.HOTEL_OWNER || item.branchId === branch.id);
      await this.ensureGroup("group_branch", actor.hotel_owner_id, actor.hotel_id, branch.id, members.map((item) => item.id));
    }
  }

  private async ensureGroup(type: string, hotelOwnerId: string, hotelId: string, branchId: string, memberIds: string[]) {
    let conversation = await this.prisma.conversation.findFirst({
      where: type === "group_branch" ? { hotelId, type, branchId } : { hotelId, type },
      include: { members: true },
    });
    if (!conversation) {
      conversation = await this.prisma.conversation.create({
        data: {
          hotelOwnerId,
          hotelId,
          branchId,
          type,
          createdByAdminId: null,
        },
        include: { members: true },
      });
    }
    const existing = new Set(conversation.members.map((member) => member.accountId));
    const missing = memberIds.filter((id) => !existing.has(id));
    if (missing.length) {
      await this.prisma.conversationMember.createMany({
        data: missing.map((accountId) => ({
          conversationId: conversation!.id,
          accountId,
          canSend: true,
          unreadCount: 0,
        })),
        skipDuplicates: true,
      });
    }
  }

  private async visibleOpenTasks(actor: AuthPrincipal) {
    const where: Prisma.TaskWhereInput = {
      status: { in: [...OPEN_TASK_STATUSES] },
      archiveStatus: TaskArchiveStatus.ACTIVE,
      NOT: {
        sourceAi: { is: { kind: "room", serviceOpen: false } },
      },
    };
    if (actor.role === AccountRole.HOTEL_OWNER) {
      where.hotelOwnerId = actor.hotel_owner_id ?? undefined;
      where.hotelId = actor.hotel_id ?? undefined;
    } else if (actor.role === AccountRole.HOTEL_VP) {
      where.hotelOwnerId = actor.hotel_owner_id ?? undefined;
      where.hotelId = actor.hotel_id ?? undefined;
      const ids = actor.managed_branch_ids ?? [];
      where.branchId = { in: ids.length > 0 ? ids : ["__none__"] };
    } else if (
      actor.role === AccountRole.BRANCH_ADMIN ||
      actor.role === AccountRole.STAFF ||
      actor.role === AccountRole.FRONT_DESK ||
      actor.role === AccountRole.AI
    ) {
      where.branchId = actor.branch_id ?? undefined;
    } else {
      return [];
    }
    return this.prisma.task.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      take: 200,
    });
  }

  /** 同一 AI 在其他员工会话里的最新完整通知，供还没写到本人会话时对齐展示 */
  private async latestAiNotifyByInstance(hotelId: string) {
    const rows = await this.prisma.message.findMany({
      where: {
        hotelId,
        action: { in: ["guest_service_notify", "guest_relay_notify"] },
        conversation: {
          archiveStatus: ConversationArchiveStatus.ACTIVE,
          type: "ai_staff",
        },
      },
      orderBy: { createdAt: "desc" },
      take: 300,
      select: {
        body: true,
        conversation: { select: { peerKey: true } },
      },
    });
    const map = new Map<string, string>();
    for (const row of rows) {
      const peerKey = row.conversation.peerKey ?? "";
      const aiId = peerKey.startsWith("ai:") ? peerKey.split(":")[1] : "";
      const body = row.body.trim();
      if (!aiId || !body || map.has(aiId)) continue;
      map.set(aiId, body);
    }
    return map;
  }

  private preferSharedAiNotify(own: string, shared: string | undefined, taskPreview: string): string {
    const text = own.trim();
    const full = shared?.trim() || "";
    const stub =
      !text ||
      text === "暂无消息" ||
      text === taskPreview ||
      /^任务：/.test(text);
    if (full && stub) return full;
    return text || full || taskPreview || "暂无消息";
  }

  private taskPreviewLine(task: {
    serviceCode: string;
    configSnapshot?: Prisma.JsonValue | null;
  }): string {
    const slots = this.readTaskSlots(task.configSnapshot ?? null);
    const summary =
      (typeof slots.summary === "string" && slots.summary.trim()) ||
      (typeof slots.guest_text === "string" && slots.guest_text.trim()) ||
      "";
    const service =
      task.serviceCode === "guest_service"
        ? "客房服务"
        : task.serviceCode === "delivery"
          ? "客房送物"
          : task.serviceCode === "cleaning"
            ? "客房清扫"
            : task.serviceCode;
    if (summary) {
      const short = summary.length > 40 ? `${summary.slice(0, 40)}…` : summary;
      return `${service}：${short}`;
    }
    return `${service} · 待处理`;
  }

  private readTaskSlots(snapshot: Prisma.JsonValue | null): Record<string, unknown> {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return {};
    const slots = (snapshot as Record<string, unknown>).slots;
    if (!slots || typeof slots !== "object" || Array.isArray(slots)) return {};
    return slots as Record<string, unknown>;
  }

  private async tasksForAi(actor: AuthPrincipal, aiInstanceId: string) {
    const tasks = await this.visibleOpenTasks(actor);
    const recent = await this.prisma.task.findMany({
      where: {
        sourceAiInstanceId: aiInstanceId,
        hotelId: actor.hotel_id ?? undefined,
        archiveStatus: TaskArchiveStatus.ACTIVE,
      },
      orderBy: { updatedAt: "desc" },
      take: 20,
    });
    const visibleIds = new Set(tasks.map((task) => task.id));
    const rows = recent.filter((task) => actor.role === AccountRole.HOTEL_OWNER || visibleIds.has(task.id) || task.sourceAiInstanceId === aiInstanceId);
    const scoped =
      actor.role === AccountRole.HOTEL_OWNER
        ? rows
        : rows.filter((task) => task.branchId === actor.branch_id);
    const summaries = await this.translate.many(
      scoped.map((task) => this.taskPreviewLine(task)),
      this.translate.usageFor(actor),
    );
    return scoped.map((task, i) => ({
      id: task.id,
      service_code: task.serviceCode,
      status: task.status,
      priority: task.priority,
      room_id: task.roomId,
      version: task.version,
      updated_at: task.updatedAt.toISOString(),
      summary: summaries[i] ?? this.taskPreviewLine(task),
    }));
  }

  private async ensureMember(conversationId: string, accountId: string, canSend: boolean) {
    await this.prisma.conversationMember.upsert({
      where: { conversationId_accountId: { conversationId, accountId } },
      create: { conversationId, accountId, canSend, unreadCount: 0 },
      update: { canSend },
    });
  }

  /**
   * 前台打开客房/前台/播报 AI：复用同分区经理（或老板）的 AI 会话，可发送。
   */
  private async openFrontDeskSharedAi(
    actor: AuthPrincipal,
    peer: Person,
    hotelId: string,
    branchId: string,
  ) {
    const aiInstanceId = peer.ai_instance_id!;
    const peerAccountId = peer.account_id;
    const manager = await this.resolveBranchManager(hotelId, branchId, peer.created_by_admin_id);
    const peerKey = `ai:${aiInstanceId}:${manager.id}`;
    const roomClosed =
      (peer.ai_kind ?? "room") === "room" && peer.stay_open === false;

    let conversation = await this.prisma.conversation.findFirst({
      where: { hotelId, peerKey, archiveStatus: ConversationArchiveStatus.ACTIVE },
      include: { members: true, messages: { take: 1, orderBy: { createdAt: "desc" } } },
    });
    if (!conversation) {
      conversation = await this.prisma.conversation.findFirst({
        where: {
          hotelId,
          archiveStatus: ConversationArchiveStatus.ACTIVE,
          type: "ai_staff",
          peerKey: { startsWith: `ai:${aiInstanceId}:` },
          members: { some: { accountId: manager.id } },
        },
        include: { members: true, messages: { take: 1, orderBy: { createdAt: "desc" } } },
        orderBy: [{ lastMessageAt: "desc" }, { updatedAt: "desc" }],
      });
    }
    // 已是成员的共享会话（可能 peerKey 挂在其他经理上）
    if (!conversation) {
      conversation = await this.prisma.conversation.findFirst({
        where: {
          hotelId,
          archiveStatus: ConversationArchiveStatus.ACTIVE,
          type: "ai_staff",
          peerKey: { startsWith: `ai:${aiInstanceId}:` },
          members: { some: { accountId: actor.account_id } },
          NOT: { peerKey: { endsWith: `:${actor.account_id}` } },
        },
        include: { members: true, messages: { take: 1, orderBy: { createdAt: "desc" } } },
        orderBy: [{ lastMessageAt: "desc" }, { updatedAt: "desc" }],
      });
    }

    if (roomClosed && conversation && conversation.messages.length > 0) {
      await this.prisma.conversation.update({
        where: { id: conversation.id },
        data: {
          archiveStatus: ConversationArchiveStatus.RECYCLED,
          recycledAt: new Date(),
        },
      });
      conversation = null;
    }

    if (!conversation) {
      conversation = await this.prisma.$transaction(async (tx) => {
        const created = await tx.conversation.create({
          data: {
            hotelOwnerId: actor.hotel_owner_id!,
            hotelId,
            branchId,
            type: "ai_staff",
            peerKey,
            createdByAdminId: null,
          },
        });
        const memberRows = [
          { conversationId: created.id, accountId: manager.id, canSend: true, unreadCount: 0 },
          { conversationId: created.id, accountId: actor.account_id, canSend: true, unreadCount: 0 },
        ];
        if (peerAccountId && peerAccountId !== manager.id && peerAccountId !== actor.account_id) {
          memberRows.push({
            conversationId: created.id,
            accountId: peerAccountId,
            canSend: true,
            unreadCount: 0,
          });
        }
        await tx.conversationMember.createMany({ data: memberRows, skipDuplicates: true });
        return tx.conversation.findUniqueOrThrow({
          where: { id: created.id },
          include: { members: true, messages: { take: 1, orderBy: { createdAt: "desc" } } },
        });
      });
    } else {
      await this.ensureMember(conversation.id, manager.id, true);
      await this.ensureMember(conversation.id, actor.account_id, true);
      if (peerAccountId) await this.ensureMember(conversation.id, peerAccountId, true);
      if (!conversation.peerKey || conversation.peerKey !== peerKey) {
        await this.prisma.conversation.update({
          where: { id: conversation.id },
          data: { peerKey },
        });
      }
    }

    if (!conversation) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "会话不存在");
    }

    const me = await this.prisma.conversationMember.findUnique({
      where: {
        conversationId_accountId: {
          conversationId: conversation.id,
          accountId: actor.account_id,
        },
      },
    });
    const tasks = await this.tasksForAi(actor, aiInstanceId);
    return {
      conversation_id: conversation.id,
      title: peer.display_name,
      peer_avatar_id: peer.avatar_id,
      role: peer.role,
      kind: "ai",
      can_send: me?.canSend ?? true,
      peer_account_id: peer.account_id,
      peer_ai_instance_id: peer.ai_instance_id,
      ai_kind: peer.ai_kind,
      stay_open: peer.stay_open ?? null,
      branch_name: peer.branch_name,
      tasks,
    };
  }

  /** 同分区经理优先，其次创建该 AI 的管理员，再次酒店老板 */
  private async resolveBranchManager(
    hotelId: string,
    branchId: string,
    createdByAdminId: string | null,
  ) {
    if (createdByAdminId) {
      const creator = await this.prisma.account.findFirst({
        where: {
          id: createdByAdminId,
          hotelId,
          status: AccountStatus.ACTIVE,
          role: { in: [AccountRole.BRANCH_ADMIN, AccountRole.HOTEL_OWNER] },
        },
      });
      if (creator) return creator;
    }
    const branchAdmin = await this.prisma.account.findFirst({
      where: {
        hotelId,
        branchId,
        role: AccountRole.BRANCH_ADMIN,
        status: AccountStatus.ACTIVE,
      },
      orderBy: { createdAt: "asc" },
    });
    if (branchAdmin) return branchAdmin;
    const owner = await this.prisma.account.findFirst({
      where: {
        hotelId,
        role: AccountRole.HOTEL_OWNER,
        status: AccountStatus.ACTIVE,
      },
      orderBy: { createdAt: "asc" },
    });
    if (owner) return owner;
    throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "未找到可共享的经理或老板账号");
  }

  private isLegacyFrontDeskAiPeerKey(peerKey: string | null | undefined, frontDeskAccountId: string) {
    return Boolean(peerKey?.startsWith("ai:") && peerKey.endsWith(`:${frontDeskAccountId}`));
  }

  private async resolveBranchId(actor: AuthPrincipal, peerBranchId: string | null) {
    if (peerBranchId) return peerBranchId;
    if (actor.branch_id) return actor.branch_id;
    const branch = await this.prisma.hotelBranch.findFirst({
      where: { hotelId: actor.hotel_id ?? undefined, hotelOwnerId: actor.hotel_owner_id ?? undefined },
      orderBy: { createdAt: "asc" },
    });
    if (!branch) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请先创建分店酒店后再开始沟通");
    }
    return branch.id;
  }

  private directKey(accountId: string, peerAccountId: string | null, aiInstanceId: string | null) {
    if (aiInstanceId) return `ai:${aiInstanceId}:${accountId}`;
    const pair = [accountId, peerAccountId ?? "none"].sort();
    return `direct:${pair[0]}:${pair[1]}`;
  }

  private groupTitle(type: string, branchName: string | null) {
    if (type === "group_all") return "全员群";
    if (type === "group_managers") return "经理群";
    if (type === "group_vps") return "副总群";
    if (type === "group_branch") return `${branchName ?? "分店"} · 分店群`;
    return "会话";
  }

  private assertHotelActor(actor: AuthPrincipal) {
    if (
      actor.role === AccountRole.HOTEL_OWNER ||
      actor.role === AccountRole.HOTEL_VP ||
      actor.role === AccountRole.BRANCH_ADMIN ||
      actor.role === AccountRole.STAFF ||
      actor.role === AccountRole.FRONT_DESK ||
      actor.role === AccountRole.AI ||
      actor.role === AccountRole.GUEST
    ) {
      return;
    }
    throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "当前身份没有聊天通讯录");
  }
}
