import { t } from "../../i18n";
import { roleLabel, systemText } from "../../labels";
import type { Session } from "../../session";
import { useMiscLoad } from "./useMiscLoad";

type ContactRow = { contact_id: string; display_name: string; role: string };
type ConversationRow = {
  conversation_id: string;
  type: string;
  last_message: { body: string } | null;
  can_send: boolean;
};

export type ChatListState = {
  title: string;
  hint: string;
  contacts: Array<{ id: string; text: string }>;
  conversations: Array<{ id: string; text: string }>;
  contactsLoading: boolean;
  conversationsLoading: boolean;
  /** 联系人/会话加载错误（按出现顺序） */
  errors: string[];
  contactsEmptyText: string | null;
  conversationsEmptyText: string | null;
};

/** 聊天列表页（联系人 + 会话）。注意：微信式工作台是另一套逻辑，与此无关 */
export function useChatListPage(session: Session): ChatListState {
  const { hotelId, branchId, accessToken, role } = session;
  const contacts = useMiscLoad(
    (api) =>
      api<ContactRow[] | { items: ContactRow[] }>("/v1/chat/contacts", {
        query: { hotel_id: hotelId, branch_id: branchId },
      }),
    [accessToken, hotelId, branchId],
  );
  const conversations = useMiscLoad(
    (api) =>
      api<ConversationRow[]>("/v1/chat/conversations", {
        query: { hotel_id: hotelId, branch_id: branchId },
      }),
    [accessToken, hotelId, branchId],
  );

  const contactRows: ContactRow[] = contacts.data
    ? Array.isArray(contacts.data)
      ? contacts.data
      : contacts.data.items
    : [];
  const contactItems = contactRows.map((c) => ({
    id: c.contact_id,
    text: `${c.display_name} · ${roleLabel(c.role)}`,
  }));
  const conversationItems = (conversations.data ?? []).map((c) => ({
    id: c.conversation_id,
    text: [c.type, c.last_message ? systemText(c.last_message.body) : t("暂无消息"), c.can_send ? "" : t("只读")]
      .filter(Boolean)
      .join(" · "),
  }));

  const errors: string[] = [];
  if (contacts.error) errors.push(contacts.error);
  if (conversations.error) errors.push(conversations.error);

  return {
    title: t("聊天"),
    hint:
      role === "staff"
        ? t("服务员可以查看 AI 消息，但不能向 AI 发送消息。")
        : t("按当前身份显示可见联系人。"),
    contacts: contactItems,
    conversations: conversationItems,
    contactsLoading: contacts.loading,
    conversationsLoading: conversations.loading,
    errors,
    contactsEmptyText:
      !contacts.loading && !contacts.error && contactItems.length === 0 ? t("暂无联系人") : null,
    conversationsEmptyText:
      !conversations.loading && !conversations.error && conversationItems.length === 0
        ? t("暂无会话")
        : null,
  };
}
