import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Image as ExpoImage } from "expo-image";
import {
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Avatar, avatarGrayStyle } from "./Avatar";
import { LanguageButton } from "./LanguagePicker";
import {
  buildChatTimelineRows,
  t,
  pickGuestFigureUrl,
  useAiAvatarImages,
  useChatMessageWindow,
  useChatStickState,
  useGuestAi,
  useLocale,
  type Session,
} from "@hotel/client-core";
import { chatListNearBottom, pinChatScrollView, readChatScrollMetrics } from "./chat/pinScroll";

/** 对客 AI 单页（移动端）：逻辑全在 client-core 的 useGuestAi，这里只负责布局与渲染 */
export function GuestAiSurface(props: {
  session: Session;
  onLogout: () => void;
  /** room | front_desk；播报 AI 不走本页 */
  aiKind?: string;
  /** 客房 AI：是否已开放住次 */
  stayOpen?: boolean | null;
  /** AI 的人设形象 id（没生成过则为空，界面用姓氏首字占位） */
  avatarId?: string | null;
}) {
  useLocale();
  const ai = useGuestAi({
    session: props.session,
    aiKind: props.aiKind,
    stayOpen: props.stayOpen,
  });
  const notice = ai.currentNotice;
  const art = useAiAvatarImages(props.avatarId);
  const figureUrl = pickGuestFigureUrl(art, ai.speaking);
  const listRef = useRef<ScrollView>(null);
  const stick = useChatStickState();
  const expandingRef = useRef(false);
  const contentHeightRef = useRef(0);
  const threadKey = `${props.session.accountId}:${props.session.roomId ?? ""}:${props.stayOpen ? "open" : "closed"}`;
  const windowed = useChatMessageWindow(ai.turns.length, threadKey);
  const rows = useMemo(
    () => buildChatTimelineRows(ai.turns, windowed.visibleStart),
    [ai.turns, windowed.visibleStart],
  );
  const lastId = ai.turns[ai.turns.length - 1]?.id ?? "";
  const lastBody = ai.turns[ai.turns.length - 1]?.body ?? "";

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

  function sendAndStick() {
    stick.forceStick();
    void ai.send().then(() => pinBottom(true));
  }

  return (
    <View style={styles.shell}>
      <View style={styles.head}>
        <View style={styles.identity}>
          <Avatar url={art.iconUrl} text={ai.avatarLetter} style={styles.avatar} gray={ai.stayClosed} />
          <View>
            <Text style={styles.title}>{ai.title}</Text>
            <Text style={styles.sub}>{ai.subtitle}</Text>
          </View>
        </View>
        <View style={styles.headActions}>
          <LanguageButton dark />
          <Pressable onPress={props.onLogout}>
            <Text style={styles.logout}>{t("退出")}</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.stage}>
        <ScrollView
          ref={listRef}
          style={styles.messages}
          contentContainerStyle={styles.messagesBody}
          onScroll={onScroll}
          scrollEventThrottle={16}
          onContentSizeChange={(_w, height) => {
            if (expandingRef.current && contentHeightRef.current > 0) {
              const delta = height - contentHeightRef.current;
              if (delta > 0) listRef.current?.scrollTo({ y: delta, animated: false });
              contentHeightRef.current = 0;
              return;
            }
            // 先贴底再记高度。若先记下新高度，随后的滚动事件会以为没长高，
            // 气泡又高于 80px 时，就会把“正在看最新消息”误判成已经离开底部。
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
              <View key={row.id} style={[styles.row, row.item.role === "guest" ? styles.rowMine : null]}>
                {row.item.role === "ai" ? (
                  <Avatar
                    url={art.iconUrl}
                    text={ai.avatarLetter}
                    style={[styles.avatar, styles.avatarMini]}
                    gray={ai.stayClosed}
                  />
                ) : null}
                <View style={[styles.bubble, row.item.role === "guest" ? styles.bubbleMine : styles.bubbleAi]}>
                  <Text>{row.item.body}</Text>
                  <View style={[styles.tail, row.item.role === "guest" ? styles.tailMine : styles.tailAi]} />
                </View>
              </View>
            ),
          )}
          {ai.error ? <Text style={styles.error}>{ai.error}</Text> : null}
        </ScrollView>
        {figureUrl ? (
          <View style={styles.portrait}>
            <ExpoImage
              source={{ uri: figureUrl }}
              style={[styles.portraitPic, ai.stayClosed ? avatarGrayStyle : null]}
              contentFit="contain"
              autoplay
            />
            {ai.stayClosed ? <Text style={styles.portraitLabel}>{ai.figureLabel}</Text> : null}
          </View>
        ) : (
          <View style={styles.figure}>
            <Text style={styles.figureLetter}>{ai.avatarLetter}</Text>
            <Text style={styles.figureLabel}>{ai.figureLabel}</Text>
          </View>
        )}
      </View>

      {notice ? (
        <View style={[styles.ticker, notice.kind === "service" ? styles.tickerService : styles.tickerHotel]}>
          <Text style={styles.tickerLabel}>{notice.label}</Text>
          <Text style={styles.tickerText} numberOfLines={2}>
            {notice.text}
          </Text>
          {ai.notices.length > 1 ? (
            <Text style={styles.tickerCount}>
              {ai.noticeIndex + 1}/{ai.notices.length}
            </Text>
          ) : null}
        </View>
      ) : null}

      {ai.stayClosed ? (
        <View style={styles.closedBanner}>
          <Text style={styles.closedBannerText}>{ai.closedBannerText}</Text>
        </View>
      ) : null}
      <View style={styles.composer}>
        <TextInput
          style={styles.input}
          value={ai.text}
          onChangeText={ai.setText}
          editable={!ai.stayClosed}
          placeholder={ai.placeholder}
          multiline
        />
        <View style={styles.actions}>
          <Pressable
            style={[styles.iconBtn, ai.stayClosed ? styles.iconBtnDisabled : null]}
            disabled={ai.stayClosed}
            onPress={ai.toggleVoiceEnabled}
            accessibilityRole="switch"
            accessibilityState={{ checked: ai.voiceEnabled, disabled: ai.stayClosed }}
            accessibilityLabel={ai.voiceToggleLabel}
          >
            <Ionicons
              name={ai.voiceEnabled ? "volume-high" : "volume-mute"}
              size={24}
              color={ai.voiceEnabled ? "#1f3b57" : "#8a96a3"}
            />
          </Pressable>
          {ai.voiceSupported ? (
            <Pressable
              style={[
                styles.iconBtn,
                ai.voiceInputOn ? styles.micBtnOn : null,
                ai.micDisabled ? styles.iconBtnDisabled : null,
              ]}
              disabled={ai.micDisabled}
              onPress={() => void ai.toggleVoiceInput()}
              accessibilityRole="switch"
              accessibilityState={{ checked: ai.voiceInputOn, disabled: ai.micDisabled }}
              accessibilityLabel={ai.micButtonLabel}
            >
              <Ionicons
                name={ai.voiceInputOn ? "mic" : "mic-off"}
                size={24}
                color={ai.voiceInputOn ? "#0f7b4a" : "#8a96a3"}
              />
            </Pressable>
          ) : null}
          <Pressable
            style={[styles.iconBtn, styles.send, ai.sendDisabled ? styles.iconBtnDisabled : null]}
            disabled={ai.sendDisabled}
            onPress={sendAndStick}
            accessibilityRole="button"
            accessibilityLabel={ai.sendLabel}
          >
            <Ionicons name="paper-plane" size={22} color="white" />
          </Pressable>
        </View>
        {ai.voiceInputOn ? (
          <View style={styles.micMeterBlock}>
            <Text style={styles.listenHint} numberOfLines={1}>
              {ai.micInputText}
            </Text>
            <View style={styles.micMeterTrack}>
              <View style={[styles.micMeterFill, { width: `${ai.micLevelPercent}%` }]} />
            </View>
            <Text style={styles.listenHint}>{ai.micMeterHint}</Text>
          </View>
        ) : ai.listenHint ? (
          <Text style={styles.listenHint}>{ai.listenHint}</Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  shell: { flex: 1, backgroundColor: "#ededed" },
  head: {
    backgroundColor: "#2e2e2e",
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  identity: { flexDirection: "row", alignItems: "center", gap: 10 },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 8,
    backgroundColor: "#3d7ea6",
    alignItems: "center",
    justifyContent: "center",
  },
  avatarMini: { width: 28, height: 28 },
  title: { color: "white", fontWeight: "700", fontSize: 16 },
  sub: { color: "#c8c8c8", fontSize: 12 },
  headActions: { flexDirection: "row", alignItems: "center", gap: 14 },
  logout: { color: "#9ad0a8" },
  closedBanner: {
    marginHorizontal: 12,
    marginBottom: 8,
    padding: 12,
    borderRadius: 10,
    backgroundColor: "#f3f4f6",
    borderWidth: 1,
    borderColor: "#d8dee6",
  },
  closedBannerText: { color: "#5c6b7a", fontSize: 13, lineHeight: 18 },
  stage: { flex: 1, flexDirection: "row", paddingTop: 12 },
  messages: { flex: 1 },
  messagesBody: { padding: 12, gap: 10 },
  chatStamp: {
    alignSelf: "center",
    backgroundColor: "rgba(0,0,0,0.08)",
    color: "#6b7280",
    fontSize: 12,
    paddingHorizontal: 10,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: "hidden",
    marginVertical: 4,
  },
  row: { flexDirection: "row", alignItems: "flex-start", gap: 8, marginBottom: 10, justifyContent: "flex-end" },
  rowMine: { justifyContent: "flex-start" },
  bubble: { maxWidth: "78%", borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  tail: {
    position: "absolute",
    top: 12,
    width: 0,
    height: 0,
    borderWidth: 7,
    borderColor: "transparent",
  },
  tailAi: { right: -12, borderLeftColor: "white" },
  tailMine: { left: -12, borderRightColor: "#c9e7b8" },
  bubbleAi: { backgroundColor: "white" },
  bubbleMine: { backgroundColor: "#c9e7b8" },
  figure: {
    width: 88,
    margin: 10,
    borderRadius: 16,
    backgroundColor: "#dbe7f2",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  portrait: { width: "38%", justifyContent: "flex-end", alignItems: "center", paddingRight: 4, overflow: "hidden" },
  portraitPic: { width: "100%", aspectRatio: 3 / 4, maxHeight: "100%" },
  portraitLabel: {
    position: "absolute",
    bottom: 10,
    backgroundColor: "rgba(31,59,87,0.75)",
    color: "white",
    fontSize: 12,
    paddingHorizontal: 10,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: "hidden",
  },
  figureLetter: { fontSize: 28, fontWeight: "700", color: "#1f3b57" },
  figureLabel: { fontSize: 12, color: "#5c6b7a" },
  ticker: {
    marginHorizontal: 10,
    marginBottom: 8,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  tickerService: { backgroundColor: "#fff4d6" },
  tickerHotel: { backgroundColor: "#e8f1fb" },
  tickerLabel: { fontSize: 12, fontWeight: "700", color: "#1f3b57" },
  tickerText: { flex: 1, fontSize: 13, color: "#1c2430" },
  tickerCount: { fontSize: 11, color: "#5c6b7a" },
  composer: {
    backgroundColor: "white",
    borderTopWidth: 1,
    borderTopColor: "#e6ebf0",
    padding: 10,
    gap: 8,
  },
  input: {
    minHeight: 56,
    borderWidth: 1,
    borderColor: "#d5dbe3",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    textAlignVertical: "top",
  },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 10, flexWrap: "wrap" },
  iconBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#eef2f6",
    borderWidth: 1,
    borderColor: "transparent",
  },
  iconBtnDisabled: { opacity: 0.45 },
  micBtnOn: {
    backgroundColor: "#d9ebe0",
    borderColor: "#7bb892",
  },
  send: { backgroundColor: "#1f3b57" },
  listenHint: { color: "#5c6b7a", fontSize: 12, marginTop: 2 },
  micMeterBlock: { gap: 6 },
  micMeterTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: "#e8eef4",
    overflow: "hidden",
  },
  micMeterFill: {
    height: 8,
    borderRadius: 4,
    backgroundColor: "#2f6fed",
  },
  error: { color: "#9b2c2c", marginTop: 8 },
});
