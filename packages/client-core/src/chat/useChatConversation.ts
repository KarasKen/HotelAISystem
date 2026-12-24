import { useCallback, useEffect, useMemo, useState } from "react";
import { errorMessage, useApi, usePlatform } from "../client";
import { t } from "../i18n";
import { aiRoleLabel, avatarText, roleLabel, serviceLabel, statusLabel, systemText } from "../labels";
import type { Session } from "../session";
import { findPeerPerson, newId } from "./helpers";
import type {
  ChatHeaderView,
  ChatInbox,
  ChatThreadMessage,
  ChatPerson,
  ChatTask,
  ChatInboxSession,
  ChatMessageView,
  ChatOpenConversation,
  ChatRelatedTaskView,
  ChatStayCommandsView,
  OutgoingChatMessage,
} from "./types";
import { useChatMessageAssist } from "./useChatMessageAssist";
import { canRecordChatVoice, formatVoiceDurationLabel } from "./voiceMessage";

type LockStay = { aiInstanceId: string; stay_open: boolean };

export type UseChatConversationParams = {
  session: Session;
  people: ChatPerson[];
  fetchInbox: () => Promise<ChatInbox>;
  setError: (message: string | null) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  /** 打开会话后（切到「消息」页） */
  onOpened: () => void;
  /** 我自己的头像 id（我发的消息显示我的头像） */
  myAvatarId?: string | null;
};

/** 当前会话：消息、发送、开房/退房指令 */
export function useChatConversation(params: UseChatConversationParams) {
  const { session, people, fetchInbox, setError, busy, setBusy, onOpened, myAvatarId } = params;
  const api = useApi();
  const { ui } = usePlatform();
  const [chat, setChat] = useState<ChatOpenConversation | null>(null);
  const [messages, setMessages] = useState<ChatThreadMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [checkoutArmed, setCheckoutArmed] = useState(false);

  const conversationId = chat?.conversation_id ?? null;
  const humanAssist = Boolean(chat && chat.kind !== "ai");
  const assist = useChatMessageAssist({
    enabled: humanAssist,
    conversationId,
    setError,
  });

  // 换会话/离开会话时撤销退房确认
  useEffect(() => {
    setCheckoutArmed(false);
  }, [conversationId]);

  /** 刷新收件箱，并把客房 AI 的开放状态同步到当前会话 */
  const refreshInbox = useCallback(
    async (opts?: { lockStay?: LockStay }) => {
      const data = await fetchInbox();
      setChat((prev) => {
        if (!prev?.peer_ai_instance_id) return prev;
        if (opts?.lockStay && opts.lockStay.aiInstanceId === prev.peer_ai_instance_id) {
          return { ...prev, stay_open: opts.lockStay.stay_open };
        }
        const person = data.people.find((row) => row.ai_instance_id === prev.peer_ai_instance_id);
        if (!person || person.stay_open === prev.stay_open) return prev;
        return { ...prev, stay_open: person.stay_open ?? null };
      });
    },
    [fetchInbox],
  );

  /** 拉取消息（时间正序）并标记已读 */
  const refreshMessages = useCallback(
    async (id: string) => {
      const rows = await api<ChatThreadMessage[]>(`/v1/chat/conversations/${id}/messages`);
      const ordered = [...rows].reverse();
      setMessages(ordered);
      const last = ordered[ordered.length - 1];
      if (last) {
        await api(`/v1/chat/conversations/${id}/read`, {
          method: "POST",
          body: { last_read_message_id: last.message_id },
        }).catch(() => undefined);
      }
    },
    [api],
  );

  /** 重新拉取当前会话上下文（任务列表等） */
  const reloadContext = useCallback(async () => {
    if (!conversationId) return;
    const context = await api<ChatOpenConversation>(`/v1/chat/conversations/${conversationId}/context`);
    setChat(context);
  }, [api, conversationId]);

  const closeChat = useCallback(() => {
    setCheckoutArmed(false);
    setChat(null);
  }, []);

  const openConversation = useCallback(
    async (id: string) => {
      const context = await api<ChatOpenConversation>(`/v1/chat/conversations/${id}/context`);
      setChat(context);
      onOpened();
      await refreshMessages(id);
      await refreshInbox();
    },
    [api, onOpened, refreshMessages, refreshInbox],
  );

  const openPerson = useCallback(
    async (person: ChatPerson) => {
      setError(null);
      try {
        const opened = await api<ChatOpenConversation>("/v1/chat/direct", {
          method: "POST",
          body: {
            ...(person.account_id ? { peer_account_id: person.account_id } : {}),
            ...(person.ai_instance_id ? { peer_ai_instance_id: person.ai_instance_id } : {}),
          },
        });
        setChat({
          ...opened,
          ai_kind: opened.ai_kind ?? person.ai_kind ?? null,
          peer_ai_instance_id: opened.peer_ai_instance_id ?? person.ai_instance_id,
          stay_open: opened.stay_open ?? person.stay_open ?? null,
        });
        onOpened();
        await refreshMessages(opened.conversation_id);
        await refreshInbox();
      } catch (err) {
        setError(errorMessage(err, t("无法打开会话")));
      }
    },
    [api, onOpened, refreshMessages, refreshInbox, setError],
  );

  const openSession = useCallback(
    async (item: ChatInboxSession) => {
      setError(null);
      try {
        const peer = findPeerPerson(item, people);
        // AI 会话走 direct，保证带上任务列表并落到正确会话
        if ((item.kind === "ai" || item.peer_ai_instance_id) && peer) {
          await openPerson(peer);
          return;
        }
        if (item.conversation_id) {
          await openConversation(item.conversation_id);
          return;
        }
        if (peer) await openPerson(peer);
      } catch (err) {
        setError(errorMessage(err, t("无法打开会话")));
      }
    },
    [people, openPerson, openConversation, setError],
  );

  /** 文本 / 语音 / 任务卡共用这一条发送链路 */
  const sendMessage = useCallback(
    async (outgoing: OutgoingChatMessage) => {
      if (!chat) return;
      if (outgoing.kind !== "voice" && !outgoing.text.trim()) return;
      setBusy(true);
      setError(null);
      try {
        const payload =
          outgoing.kind === "voice"
            ? {
                conversation_id: chat.conversation_id,
                client_message_id: newId(),
                action: "voice",
                voice: {
                  mime: outgoing.mime,
                  data_base64: outgoing.dataBase64,
                  duration_ms: outgoing.durationMs,
                },
              }
            : {
                conversation_id: chat.conversation_id,
                client_message_id: newId(),
                body: outgoing.text.trim(),
                action: outgoing.kind === "task_card" ? "task_card" : "text",
              };
        await api("/v1/chat/messages", { method: "POST", body: payload });
        if (outgoing.kind === "text") setDraft("");
        await refreshMessages(chat.conversation_id);
        await refreshInbox();
      } catch (err) {
        setError(errorMessage(err, t("发送失败")));
      } finally {
        setBusy(false);
      }
    },
    [api, chat, refreshMessages, refreshInbox, setBusy, setError],
  );

  const submitDraft = useCallback(
    () => sendMessage({ kind: "text", text: draft }),
    [sendMessage, draft],
  );

  const sendTaskCard = useCallback(
    (task: ChatTask) =>
      sendMessage({
        kind: "task_card",
        text: t("任务：{service}，状态 {status}", {
          service: serviceLabel(task.service_code),
          status: statusLabel(task.status),
        }),
      }),
    [sendMessage],
  );

  const sendVoice = useCallback(
    (voice: { mime: string; dataBase64: string; durationMs: number }) =>
      sendMessage({ kind: "voice", ...voice }),
    [sendMessage],
  );

  // ---------- 客房开放 / 退房 ----------

  const canManageStay =
    session.role === "hotel_owner" ||
    session.role === "hotel_vp" ||
    session.role === "branch_admin" ||
    session.role === "front_desk";

  const openStay = useCallback(async () => {
    const aiInstanceId = chat?.peer_ai_instance_id;
    if (!chat || !aiInstanceId) return;
    const title = chat.title;
    setCheckoutArmed(false);
    if (chat.stay_open === true) {
      void ui.alert(t("已开放"), t("「{title}」当前已是开放状态", { title }));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ binding_code?: string | null }>(`/v1/stays/by-ai/${aiInstanceId}/open`, {
        method: "POST",
      });
      await refreshInbox({ lockStay: { aiInstanceId, stay_open: true } });
      // 开房=新客人：空白会话，不上拉回收站旧聊天
      setMessages([]);
      const opened = await api<ChatOpenConversation>("/v1/chat/direct", {
        method: "POST",
        body: {
          peer_ai_instance_id: aiInstanceId,
          ...(chat.peer_account_id ? { peer_account_id: chat.peer_account_id } : {}),
        },
      });
      setChat({
        ...opened,
        ai_kind: opened.ai_kind ?? chat.ai_kind ?? null,
        peer_ai_instance_id: opened.peer_ai_instance_id ?? aiInstanceId,
        stay_open: true,
      });
      await refreshMessages(opened.conversation_id);
      const notice = t("已向「{title}」下达开放，本住从空白会话开始", { title });
      const lines = res.binding_code ? [notice, t("入住码：{code}", { code: res.binding_code })] : [notice];
      void ui.alert(t("开放成功"), lines.join("\n"));
    } catch (err) {
      setError(errorMessage(err, t("开放失败")));
    } finally {
      setBusy(false);
    }
  }, [api, chat, refreshInbox, refreshMessages, setBusy, setError, ui]);

  /** 第一次调用只「武装」，再调用一次才真正退房 */
  const checkoutStay = useCallback(async () => {
    const aiInstanceId = chat?.peer_ai_instance_id;
    if (!chat || !aiInstanceId) return;
    if (!checkoutArmed) {
      setCheckoutArmed(true);
      return;
    }
    const title = chat.title;
    setCheckoutArmed(false);
    setBusy(true);
    setError(null);
    try {
      await api(`/v1/stays/by-ai/${aiInstanceId}/checkout`, { method: "POST" });
      await refreshInbox({ lockStay: { aiInstanceId, stay_open: false } });
      setMessages([]);
      setChat((prev) => (prev ? { ...prev, stay_open: false, tasks: [] } : prev));
      void ui.alert(t("退房完成"), t("「{title}」已退房：服务已关闭，任务与聊天已归档", { title }));
    } catch (err) {
      const message = errorMessage(err, t("退房失败"));
      setError(message);
      void ui.alert(t("退房失败"), message);
    } finally {
      setBusy(false);
    }
  }, [api, chat, checkoutArmed, refreshInbox, setBusy, setError, ui]);

  const cancelCheckout = useCallback(() => setCheckoutArmed(false), []);

  // ---------- 视图模型 ----------

  const header = useMemo<ChatHeaderView | null>(() => {
    if (!chat) return null;
    const kindText =
      chat.kind === "group" ? t("人员群") : chat.kind === "ai" ? aiRoleLabel(chat.ai_kind) : roleLabel(chat.role);
    return {
      title: systemText(chat.title),
      subtitle: chat.can_send ? kindText : [kindText, t("只读")].join(" · "),
      canSend: chat.can_send,
      readonlyHint: t("服务员可以查看 AI 消息和相关任务，但不能向 AI 发送消息。"),
    };
  }, [chat]);

  const stayCommands = useMemo<ChatStayCommandsView | null>(() => {
    if (
      !chat ||
      !canManageStay ||
      chat.kind !== "ai" ||
      (chat.ai_kind ?? "room") !== "room" ||
      !chat.peer_ai_instance_id
    ) {
      return null;
    }
    return {
      aiInstanceId: chat.peer_ai_instance_id,
      title: chat.title,
      stayOpen: chat.stay_open ?? null,
      statusText: busy ? t("处理中…") : chat.stay_open ? t("当前：已开放") : t("当前：未开放（灰显）"),
      openLabel: busy ? t("处理中…") : t("下达开放"),
      checkoutLabel: busy ? t("退房中…") : checkoutArmed ? t("再点一次确认退房") : t("下达退房"),
      checkoutArmed,
      busy,
    };
  }, [chat, canManageStay, busy, checkoutArmed]);

  const relatedTasks = useMemo<ChatRelatedTaskView[]>(() => {
    if (!chat) return [];
    return (chat.tasks ?? []).map((task) => ({
      id: task.id,
      task,
      text: `${serviceLabel(task.service_code)} · ${statusLabel(task.status)}${task.summary ? ` · ${task.summary}` : ""}`,
      canSendCard: chat.can_send && (chat.kind !== "ai" || session.role !== "staff"),
    }));
  }, [chat, session.role]);

  const messageViews = useMemo<ChatMessageView[]>(
    () =>
      messages.map((message) => {
        const mine = message.sender_account_id === session.accountId;
        const senderName = message.sender_display_name ?? "";
        const isVoice = message.action === "voice" || Boolean(message.media_id);
        const voiceDurationMs = message.media_duration_ms ?? 0;
        const translation = assist.translations[message.message_id];
        const transcript = assist.transcripts[message.message_id];
        const canTranslate = humanAssist && !isVoice && Boolean(message.body.trim());
        const canTranscribe = humanAssist && isVoice && Boolean(message.media_id);
        return {
          id: message.message_id,
          mine,
          senderName: mine ? "" : senderName,
          avatarText: avatarText(mine ? session.displayName : (message.sender_display_name ?? t("聊"))),
          avatarId: mine ? (myAvatarId ?? null) : (message.sender_avatar_id ?? null),
          body: isVoice ? systemText(message.body) : message.body,
          isTaskCard: message.action === "task_card",
          isVoice,
          mediaId: message.media_id ?? null,
          voiceDurationMs,
          voiceDurationLabel: isVoice ? formatVoiceDurationLabel(voiceDurationMs || 1000) : "",
          createdAt: message.created_at || null,
          canTranslate,
          translating: Boolean(translation?.busy),
          translatedText: translation?.text || null,
          translateLabel: translation?.busy ? t("翻译中…") : translation?.text ? t("收起翻译") : t("翻译"),
          canTranscribe,
          transcribing: Boolean(transcript?.busy),
          transcriptText: transcript?.text || null,
          transcribeLabel: transcript?.busy ? t("转文字中…") : transcript?.text ? t("收起文字") : t("转文字"),
        };
      }),
    [messages, session.accountId, session.displayName, myAvatarId, humanAssist, assist.translations, assist.transcripts],
  );

  return {
    chat,
    header,
    messages: messageViews,
    draft,
    setDraft,
    related: relatedTasks,
    stayCommands,
    refreshInbox,
    refreshMessages,
    reloadContext,
    openSession,
    openPerson,
    closeChat,
    sendMessage,
    submitDraft,
    canSubmitDraft: !busy && draft.trim() !== "",
    canRecordVoice: canRecordChatVoice() && Boolean(header?.canSend),
    sendVoice,
    sendTaskCard,
    openStay,
    checkoutStay,
    cancelCheckout,
    translateMessage: assist.translateMessage,
    transcribeVoice: assist.transcribeVoice,
  };
}
