import { Text, View } from "react-native";
import { t, useChatListPage, type Session } from "@hotel/client-core";
import { miscStyles as s } from "./miscStyles";

/** 联系人 / 会话列表（非微信式工作台） */
export function ChatPage(props: { session: Session }) {
  const chat = useChatListPage(props.session);
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{chat.title}</Text>
      <Text style={s.muted}>{chat.hint}</Text>
      {chat.errors.map((message) => (
        <Text key={message} style={s.error}>
          {message}
        </Text>
      ))}
      <Text style={s.sectionTitle}>{t("联系人")}</Text>
      {chat.contacts.map((c) => (
        <View key={c.id} style={s.listRow}>
          <Text>{c.text}</Text>
        </View>
      ))}
      {chat.contactsEmptyText ? <Text style={s.muted}>{chat.contactsEmptyText}</Text> : null}
      <Text style={s.sectionTitle}>{t("会话")}</Text>
      {chat.conversations.map((c) => (
        <View key={c.id} style={s.listRow}>
          <Text>{c.text}</Text>
        </View>
      ))}
      {chat.conversationsEmptyText ? <Text style={s.muted}>{chat.conversationsEmptyText}</Text> : null}
    </View>
  );
}
