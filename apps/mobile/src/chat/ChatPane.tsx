import { useEffect, useMemo, useRef } from "react";
import { NativeScrollEvent, NativeSyntheticEvent, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import {
  buildChatTimelineRows,
  useChatMessageWindow,
  type ChatWorkspace,
} from "@hotel/client-core";
import { Avatar } from "../Avatar";
import { styles } from "./styles";

export function ChatPane({ ws }: { ws: ChatWorkspace }) {
  const header = ws.chatHeader;
  const stay = ws.stayCommands;
  const listRef = useRef<ScrollView>(null);
  const stickRef = useRef(true);
  const threadKey = ws.chat?.conversation_id ?? "none";
  const windowed = useChatMessageWindow(ws.messages.length, threadKey);
  const rows = useMemo(
    () => buildChatTimelineRows(ws.messages, windowed.visibleStart),
    [ws.messages, windowed.visibleStart],
  );
  const lastId = ws.messages[ws.messages.length - 1]?.id ?? "";
  const expandingRef = useRef(false);
  const contentHeightRef = useRef(0);

  useEffect(() => {
    stickRef.current = true;
    listRef.current?.scrollToEnd({ animated: false });
  }, [threadKey]);

  useEffect(() => {
    if (!stickRef.current) return;
    listRef.current?.scrollToEnd({ animated: true });
  }, [lastId, rows.length]);

  if (!ws.chat || !header) return null;

  function onScroll(event: NativeSyntheticEvent<NativeScrollEvent>) {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    stickRef.current = contentSize.height - contentOffset.y - layoutMeasurement.height < 80;
    if (contentOffset.y < 36 && windowed.hasOlder && !expandingRef.current) {
      expandingRef.current = true;
      contentHeightRef.current = contentSize.height;
      windowed.expandOlder();
      requestAnimationFrame(() => {
        expandingRef.current = false;
      });
    }
  }

  return (
    <View style={styles.chatPane}>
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
      <ScrollView
        ref={listRef}
        style={styles.chatMessages}
        contentContainerStyle={styles.chatMessagesBody}
        onScroll={onScroll}
        scrollEventThrottle={16}
        onContentSizeChange={(_w, height) => {
          if (expandingRef.current && contentHeightRef.current > 0) {
            const delta = height - contentHeightRef.current;
            if (delta > 0) listRef.current?.scrollTo({ y: delta, animated: false });
            contentHeightRef.current = 0;
            return;
          }
          if (stickRef.current) listRef.current?.scrollToEnd({ animated: false });
        }}
      >
        {windowed.hasOlder ? <Text style={styles.chatStamp}>上滑查看更早消息</Text> : null}
        {rows.map((row) =>
          row.kind === "stamp" ? (
            <Text key={row.id} style={styles.chatStamp}>
              {row.label}
            </Text>
          ) : (
            <View key={row.id} style={[styles.msgRow, row.item.mine ? styles.msgRowMine : null]}>
              <Avatar
                url={ws.avatarUrlOf(row.item.avatarId)}
                text={row.item.avatarText}
                style={[styles.msgAvatar, { backgroundColor: row.item.mine ? "#3d6b8c" : "#5c6b7a" }]}
              />
              <View
                style={[
                  styles.bubble,
                  row.item.isTaskCard ? styles.bubbleTask : null,
                  row.item.mine ? styles.mine : null,
                ]}
              >
                {!row.item.mine ? <Text style={styles.muted}>{row.item.senderName}</Text> : null}
                <Text>{row.item.body}</Text>
              </View>
            </View>
          ),
        )}
        {ws.messages.length === 0 ? <Text style={styles.muted}>还没有消息。可以在这里沟通任务。</Text> : null}
      </ScrollView>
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
            onPress={() => {
              stickRef.current = true;
              void ws.submitDraft().then(() => listRef.current?.scrollToEnd({ animated: true }));
            }}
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
