import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  ChatVoiceRecorder,
  CHAT_VOICE_MAX_MS,
  buildChatTimelineRows,
  errorMessage,
  formatVoiceDurationLabel,
  isChatComposerSendKey,
  t,
  useChatMessageWindow,
  useChatStickState,
  useChatVoicePlayback,
  type ChatWorkspace,
} from "@hotel/client-core";
import { Avatar } from "../Avatar";
import { chatListNearBottom, pinChatScrollView, readChatScrollMetrics } from "./pinScroll";
import { styles } from "./styles";

export function ChatPane({ ws }: { ws: ChatWorkspace }) {
  const header = ws.chatHeader;
  const stay = ws.stayCommands;
  const listRef = useRef<ScrollView>(null);
  const stick = useChatStickState();
  const recorderRef = useRef<ChatVoiceRecorder | null>(null);
  const armingRef = useRef(false);
  const [recording, setRecording] = useState(false);
  const [recordMs, setRecordMs] = useState(0);
  const voice = useChatVoicePlayback({ onError: ws.setError });
  const threadKey = ws.chat?.conversation_id ?? "none";
  const windowed = useChatMessageWindow(ws.messages.length, threadKey);
  const rows = useMemo(
    () => buildChatTimelineRows(ws.messages, windowed.visibleStart),
    [ws.messages, windowed.visibleStart],
  );
  const lastId = ws.messages[ws.messages.length - 1]?.id ?? "";
  const lastBody = ws.messages[ws.messages.length - 1]?.body ?? "";
  const expandingRef = useRef(false);
  const contentHeightRef = useRef(0);

  function pinBottom(animated: boolean) {
    const height = pinChatScrollView(listRef.current, animated);
    if (height > 0) stick.noteHeight(height);
  }

  function pinBottomSoon() {
    pinBottom(false);
    requestAnimationFrame(() => pinBottom(false));
    setTimeout(() => {
      if (stick.stickRef.current || chatListNearBottom(listRef.current)) pinBottom(false);
    }, 80);
  }

  function keepStickIfNearBottom() {
    if (stick.stickRef.current) return true;
    if (!chatListNearBottom(listRef.current)) return false;
    stick.forceStick();
    return true;
  }

  useEffect(() => {
    stick.resetStick();
    pinBottom(false);
  }, [threadKey]);

  useLayoutEffect(() => {
    if (!keepStickIfNearBottom()) return;
    pinBottomSoon();
  }, [lastId, lastBody, rows.length]);

  useEffect(() => {
    const node = (listRef.current as unknown as { getScrollableNode?: () => Element } | null)?.getScrollableNode?.();
    if (!node || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (keepStickIfNearBottom()) pinBottom(false);
    });
    ro.observe(node);
    if (node.firstElementChild) ro.observe(node.firstElementChild);
    return () => ro.disconnect();
  }, [threadKey, lastId, lastBody, rows.length]);

  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => setRecordMs(recorderRef.current?.elapsedMs ?? 0), 200);
    return () => clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    return () => {
      recorderRef.current?.cancel();
      recorderRef.current = null;
    };
  }, []);

  if (!ws.chat || !header) return null;

  function onScroll(event: NativeSyntheticEvent<NativeScrollEvent>) {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const metrics = readChatScrollMetrics(listRef.current, {
      scrollTop: contentOffset.y,
      scrollHeight: contentSize.height,
      clientHeight: layoutMeasurement.height,
    });
    stick.onScrollMetrics(metrics.scrollTop, metrics.scrollHeight, metrics.clientHeight);
    if (contentOffset.y < 36 && windowed.hasOlder && !expandingRef.current) {
      expandingRef.current = true;
      contentHeightRef.current = contentSize.height;
      windowed.expandOlder();
      requestAnimationFrame(() => {
        expandingRef.current = false;
      });
    }
  }

  function stickBottom() {
    stick.forceStick();
    pinBottom(true);
  }

  async function beginRecord() {
    if (!ws.canRecordVoice || recording || ws.busy || armingRef.current) return;
    armingRef.current = true;
    try {
      const recorder = new ChatVoiceRecorder();
      recorderRef.current = recorder;
      await recorder.start();
      if (recorderRef.current !== recorder) {
        recorder.cancel();
        return;
      }
      setRecording(true);
      setRecordMs(0);
    } catch (err) {
      recorderRef.current = null;
      setRecording(false);
      ws.setError(errorMessage(err, t("无法开始录音")));
    } finally {
      armingRef.current = false;
    }
  }

  async function endRecord(send: boolean) {
    const recorder = recorderRef.current;
    if (!recorder) return;
    recorderRef.current = null;
    setRecording(false);
    setRecordMs(0);
    if (!send) {
      recorder.cancel();
      return;
    }
    const capture = await recorder.stop();
    if (!capture) return;
    stickBottom();
    await ws.sendVoice({
      mime: capture.mime,
      dataBase64: capture.dataBase64,
      durationMs: capture.durationMs,
    });
    stickBottom();
  }

  const voiceHandlers =
    Platform.OS === "web"
      ? {
          // Expo Web / iframe：跟网页版同一套指针事件，避免 pressIn/Out 抢跑录成静音
          onPointerDown: (event: { preventDefault?: () => void }) => {
            event.preventDefault?.();
            void beginRecord();
          },
          onPointerUp: () => void endRecord(true),
          onPointerCancel: () => void endRecord(false),
        }
      : {
          onPressIn: () => void beginRecord(),
          onPressOut: () => void endRecord(true),
        };

  return (
    <View style={styles.chatPane}>
      <View style={styles.chatPaneHead}>
        <Pressable onPress={ws.closeChat}>
          <Text style={styles.link}>{t("返回消息")}</Text>
        </Pressable>
        <Text style={styles.cardTitle}>{header.title}</Text>
        <Text style={styles.muted}>{header.subtitle}</Text>
        {stay ? (
          <View style={styles.stayCommands}>
            <Text style={styles.muted}>{t("客房指令")}</Text>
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
                <Text style={styles.stayBtnPlainText}>{t("取消")}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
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
          // 先贴底再记高度，避免新气泡撑高后被误判成离开底部
          if (keepStickIfNearBottom()) pinBottom(false);
          else stick.noteHeight(height);
        }}
      >
        {windowed.hasOlder ? <Text style={styles.chatStamp}>{t("上滑查看更早消息")}</Text> : null}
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
              <View style={[styles.msgStack, row.item.mine ? styles.msgStackMine : null]}>
                {row.item.isVoice && row.item.mediaId ? (
                  <Pressable
                    onPress={() => void voice.toggle(row.item.mediaId!)}
                    style={[
                      styles.bubble,
                      styles.voiceBubble,
                      row.item.mine ? styles.mine : null,
                      voice.playingId === row.item.mediaId ? styles.voiceBubblePlaying : null,
                      {
                        minWidth: Math.min(220, 72 + Math.round((row.item.voiceDurationMs / 1000) * 4)),
                      },
                    ]}
                  >
                    <Text style={styles.muted}>{voice.playingId === row.item.mediaId ? t("暂停") : t("播放")}</Text>
                    <Text>{row.item.voiceDurationLabel}</Text>
                  </Pressable>
                ) : (
                  <View
                    style={[
                      styles.bubble,
                      row.item.isTaskCard ? styles.bubbleTask : null,
                      row.item.mine ? styles.mine : null,
                    ]}
                  >
                    {!row.item.mine ? <Text style={styles.muted}>{row.item.senderName}</Text> : null}
                    <Text>{row.item.body}</Text>
                    {row.item.translatedText && row.item.translatedText !== row.item.body ? (
                      <Text style={styles.msgTranslation}>{row.item.translatedText}</Text>
                    ) : null}
                  </View>
                )}
                {row.item.canTranslate ? (
                  <Pressable disabled={row.item.translating} onPress={() => void ws.translateMessage(row.item.id)}>
                    <Text style={styles.msgAssist}>{row.item.translateLabel}</Text>
                  </Pressable>
                ) : null}
                {row.item.canTranscribe && row.item.mediaId ? (
                  <Pressable
                    disabled={row.item.transcribing}
                    onPress={() => void ws.transcribeVoice(row.item.id, row.item.mediaId!)}
                  >
                    <Text style={styles.msgAssist}>{row.item.transcribeLabel}</Text>
                  </Pressable>
                ) : null}
                {row.item.transcriptText ? <Text style={styles.msgTranscript}>{row.item.transcriptText}</Text> : null}
              </View>
            </View>
          ),
        )}
        {ws.messages.length === 0 ? <Text style={styles.muted}>{t("还没有消息。可以在这里沟通任务。")}</Text> : null}
      </ScrollView>
      <View style={styles.composerDock}>
        {header.canSend ? (
          <>
            <TextInput
              style={styles.input}
              placeholder={
                recording
                  ? t("正在录音 {elapsed} / 60″", { elapsed: formatVoiceDurationLabel(recordMs) })
                  : t("输入消息，沟通工作或任务")
              }
              value={ws.draft}
              onChangeText={ws.setDraft}
              editable={!recording}
              blurOnSubmit={false}
              onSubmitEditing={() => {
                if (Platform.OS === "web") return;
                if (!ws.canSubmitDraft || recording) return;
                stickBottom();
                void ws.submitDraft().then(() => stickBottom());
              }}
              onKeyPress={(event) => {
                if (Platform.OS !== "web") return;
                const native = event.nativeEvent as { key?: string; shiftKey?: boolean; isComposing?: boolean };
                if (
                  !isChatComposerSendKey({
                    key: native.key ?? "",
                    shiftKey: Boolean(native.shiftKey),
                    isComposing: native.isComposing,
                  })
                ) {
                  return;
                }
                event.preventDefault?.();
                if (!ws.canSubmitDraft || recording) return;
                stickBottom();
                void ws.submitDraft().then(() => stickBottom());
              }}
            />
            <View style={styles.composerActions}>
              {ws.canRecordVoice ? (
                <Pressable
                  disabled={ws.busy}
                  {...voiceHandlers}
                  style={[styles.button, styles.voiceBtn, recording ? styles.voiceBtnOn : null]}
                >
                  <Text style={recording ? styles.voiceBtnOnText : styles.buttonText}>
                    {recording
                      ? t("松开发送 {elapsed}", {
                          elapsed: formatVoiceDurationLabel(Math.min(recordMs, CHAT_VOICE_MAX_MS)),
                        })
                      : t("按住说话")}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                disabled={!ws.canSubmitDraft || recording}
                style={[styles.button, ws.canSubmitDraft && !recording ? null : styles.buttonDisabled]}
                onPress={() => {
                  stickBottom();
                  void ws.submitDraft().then(() => stickBottom());
                }}
              >
                <Text style={styles.buttonText}>{t("发送")}</Text>
              </Pressable>
            </View>
          </>
        ) : (
          <Text style={styles.muted}>{header.readonlyHint}</Text>
        )}
      </View>
    </View>
  );
}
