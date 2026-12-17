import { Pressable, Text, TextInput, View } from "react-native";
import type { ChatWorkspace } from "@hotel/client-core";
import { Avatar } from "../Avatar";
import { styles } from "./styles";

export function ChatPane({ ws }: { ws: ChatWorkspace }) {
  const header = ws.chatHeader;
  const stay = ws.stayCommands;
  if (!ws.chat || !header) return null;
  return (
    <View style={styles.card}>
      <Pressable onPress={ws.closeChat}>
        <Text style={styles.link}>返回消息</Text>
      </Pressable>
      <Text style={styles.cardTitle}>{header.title}</Text>
      <Text style={styles.muted}>{header.subtitle}</Text>
      {stay ? (
        <View style={styles.stayCommands}>
          <Text style={styles.muted}>客房指令</Text>
          <Text style={stay.stayOpen ? styles.stayOpen : styles.stayClosed}>{stay.statusText}</Text>
          <Pressable
            disabled={stay.busy}
            onPress={() => void ws.openStay()}
            style={[styles.stayBtn, stay.stayOpen ? styles.stayBtnDisabled : styles.stayBtnPrimary]}
          >
            <Text style={stay.stayOpen ? styles.stayBtnDisabledText : styles.stayBtnPrimaryText}>{stay.openLabel}</Text>
          </Pressable>
          <Pressable
            disabled={stay.busy}
            onPress={() => void ws.checkoutStay()}
            style={[styles.stayBtn, stay.stayOpen === false ? styles.stayBtnDisabled : styles.stayBtnDanger]}
          >
            <Text style={stay.stayOpen === false ? styles.stayBtnDisabledText : styles.stayBtnDangerText}>
              {stay.checkoutLabel}
            </Text>
          </Pressable>
          {stay.checkoutArmed ? (
            <Pressable disabled={stay.busy} onPress={ws.cancelCheckout} style={[styles.stayBtn, styles.stayBtnPlain]}>
              <Text style={styles.stayBtnPlainText}>取消</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {ws.relatedTasks.map((item) => (
        <View key={item.id} style={styles.task}>
          <Text>{item.text}</Text>
          {item.canSendCard ? (
            <Pressable onPress={() => void ws.sendTaskCard(item.task)}>
              <Text style={styles.link}>发到会话</Text>
            </Pressable>
          ) : null}
        </View>
      ))}
      {ws.messages.map((message) => (
        <View key={message.id} style={[styles.msgRow, message.mine ? styles.msgRowMine : null]}>
          <Avatar
            url={ws.avatarUrlOf(message.avatarId)}
            text={message.avatarText}
            style={[styles.msgAvatar, { backgroundColor: message.mine ? "#3d6b8c" : "#5c6b7a" }]}
          />
          <View style={[styles.bubble, message.isTaskCard ? styles.bubbleTask : null, message.mine ? styles.mine : null]}>
            {!message.mine ? <Text style={styles.muted}>{message.senderName}</Text> : null}
            <Text>{message.body}</Text>
          </View>
        </View>
      ))}
      {ws.messages.length === 0 ? <Text style={styles.muted}>还没有消息。可以在这里沟通任务。</Text> : null}
      {header.canSend ? (
        <>
          <TextInput
            style={styles.input}
            placeholder="输入消息，沟通工作或任务"
            value={ws.draft}
            onChangeText={ws.setDraft}
          />
          <Pressable
            disabled={!ws.canSubmitDraft}
            style={[styles.button, ws.canSubmitDraft ? null : styles.buttonDisabled]}
            onPress={() => void ws.submitDraft()}
          >
            <Text style={styles.buttonText}>发送</Text>
          </Pressable>
        </>
      ) : (
        <Text style={styles.muted}>{header.readonlyHint}</Text>
      )}
    </View>
  );
}
