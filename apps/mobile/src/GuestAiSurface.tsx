import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useAiAvatarImages, useGuestAi, type Session } from "@hotel/client-core";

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
  const ai = useGuestAi({
    session: props.session,
    aiKind: props.aiKind,
    stayOpen: props.stayOpen,
  });
  const notice = ai.currentNotice;
  const art = useAiAvatarImages(props.avatarId);

  return (
    <View style={styles.shell}>
      <View style={styles.head}>
        <View style={styles.identity}>
          <View style={[styles.avatar, art.iconUrl ? styles.avatarImg : null, ai.stayClosed ? styles.avatarClosed : null]}>
            {art.iconUrl ? (
              <Image source={{ uri: art.iconUrl }} style={styles.avatarPic} resizeMode="cover" />
            ) : (
              <Text style={styles.avatarText}>{ai.avatarLetter}</Text>
            )}
          </View>
          <View>
            <Text style={styles.title}>{ai.title}</Text>
            <Text style={styles.sub}>{ai.subtitle}</Text>
          </View>
        </View>
        <Pressable onPress={props.onLogout}>
          <Text style={styles.logout}>退出</Text>
        </Pressable>
      </View>

      <View style={styles.stage}>
        <ScrollView style={styles.messages} contentContainerStyle={styles.messagesBody}>
          {ai.turns.map((turn) => (
            <View key={turn.id} style={[styles.row, turn.role === "guest" ? styles.rowMine : null]}>
              {turn.role === "ai" ? (
                <View style={[styles.avatar, styles.avatarMini, art.iconUrl ? styles.avatarImg : null]}>
                  {art.iconUrl ? (
                    <Image source={{ uri: art.iconUrl }} style={styles.avatarPic} resizeMode="cover" />
                  ) : (
                    <Text style={styles.avatarText}>{ai.avatarLetter}</Text>
                  )}
                </View>
              ) : null}
              <View style={[styles.bubble, turn.role === "guest" ? styles.bubbleMine : styles.bubbleAi]}>
                <Text>{turn.body}</Text>
                {/* 气泡尾巴：AI 的朝右（对着立绘），客人的朝左 */}
                <View style={[styles.tail, turn.role === "guest" ? styles.tailMine : styles.tailAi]} />
              </View>
            </View>
          ))}
          {ai.error ? <Text style={styles.error}>{ai.error}</Text> : null}
        </ScrollView>
        {art.portraitUrl ? (
          <View style={styles.portrait}>
            <Image
              source={{ uri: art.portraitUrl }}
              style={[styles.portraitPic, ai.stayClosed ? styles.portraitClosed : null]}
              resizeMode="contain"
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
          <Pressable style={styles.toggle} disabled={ai.stayClosed} onPress={ai.toggleVoiceEnabled}>
            <Text style={styles.toggleText}>{ai.voiceEnabled ? "播报开" : "播报关"}</Text>
          </Pressable>
          {ai.voiceSupported ? (
            <Pressable
              style={[styles.micBtn, ai.voiceInputOn ? styles.micBtnOn : null]}
              disabled={ai.micDisabled}
              onPress={() => void ai.toggleVoiceInput()}
            >
              <Text style={ai.voiceInputOn ? styles.micBtnOnText : styles.ghostText}>{ai.micButtonLabel}</Text>
            </Pressable>
          ) : null}
          <Pressable style={styles.send} disabled={ai.sendDisabled} onPress={() => void ai.send()}>
            <Text style={styles.sendText}>发送</Text>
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
  avatarClosed: { backgroundColor: "#9aa3ad", opacity: 0.75 },
  avatarMini: { width: 28, height: 28 },
  avatarImg: { backgroundColor: "#c9d6e2", overflow: "hidden" },
  avatarPic: { width: "100%", height: "100%" },
  avatarText: { color: "white", fontWeight: "700" },
  title: { color: "white", fontWeight: "700", fontSize: 16 },
  sub: { color: "#c8c8c8", fontSize: 12 },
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
  // AI 的话靠右（贴着右侧立绘），客人的话靠左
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
  // 立绘：透明底胸像，贴底、偏右
  portrait: { width: "38%", justifyContent: "flex-end", alignItems: "center", paddingRight: 4, overflow: "hidden" },
  portraitPic: { width: "100%", aspectRatio: 3 / 4, maxHeight: "100%" },
  portraitClosed: { opacity: 0.6 },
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
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" },
  toggle: {
    backgroundColor: "#eef2f6",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  toggleText: { color: "#1f3b57", fontWeight: "600" },
  ghostText: { color: "#1f3b57", fontWeight: "600" },
  micBtn: {
    minWidth: 72,
    alignItems: "center",
    backgroundColor: "#eef2f6",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  micBtnOn: {
    backgroundColor: "#d9ebe0",
    borderWidth: 1,
    borderColor: "#7bb892",
  },
  micBtnOnText: { color: "#0f7b4a", fontWeight: "700" },
  send: {
    backgroundColor: "#1f3b57",
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  sendText: { color: "white", fontWeight: "600" },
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
