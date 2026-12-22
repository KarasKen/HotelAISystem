import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { t, useBroadcastAi, type Session } from "@hotel/client-core";
import { LanguageButton } from "./LanguagePicker";

/**
 * 播报 AI（移动端）：任务列表字段与其它账号看板一致；逻辑全在 client-core 的 useBroadcastAi。
 */
export function BroadcastAiSurface(props: { session: Session; onLogout: () => void }) {
  const ai = useBroadcastAi(props.session);

  return (
    <View style={styles.shell}>
      <View style={styles.head}>
        <View>
          <Text style={styles.title}>{ai.title}</Text>
          <Text style={styles.sub}>{ai.subtitle}</Text>
        </View>
        <View style={styles.headActions}>
          <LanguageButton />
          <Pressable onPress={ai.toggleVoiceEnabled}>
            <Text style={styles.link}>{ai.voiceEnabled ? t("播报开") : t("播报关")}</Text>
          </Pressable>
          <Pressable onPress={props.onLogout}>
            <Text style={styles.link}>{t("退出")}</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.banner}>
        <Text style={styles.bannerText}>{ai.bannerText}</Text>
        {ai.lastAnnounced ? <Text style={styles.bannerMuted}>{t("最近：{text}", { text: ai.lastAnnounced })}</Text> : null}
        {ai.error ? <Text style={styles.error}>{ai.error}</Text> : null}
      </View>

      <Text style={styles.sectionTitle}>{ai.sectionTitle}</Text>
      <ScrollView contentContainerStyle={styles.list}>
        {ai.rows.length === 0 ? <Text style={styles.muted}>{ai.emptyText}</Text> : null}
        {ai.rows.map((row) => (
          <View key={row.id} style={styles.taskRow}>
            <View style={styles.identity}>
              <View style={styles.avatar}>
                <Text style={styles.avatarText}>{row.aiInitial}</Text>
              </View>
              <Text style={styles.username} numberOfLines={1}>
                {row.aiNameText}
              </Text>
            </View>
            <View style={[styles.roomBadge, row.room ? null : styles.roomMissing]}>
              <Text style={[styles.roomNumber, row.room ? null : styles.roomMissingText]}>
                {row.room ?? "—"}
              </Text>
              <Text style={[styles.roomLabel, row.room ? null : styles.roomMissingText]}>
                {row.roomLabel}
              </Text>
            </View>
            <View style={styles.taskMain}>
              <View style={styles.taskTitle}>
                <Text style={styles.branch}>{row.branchText}</Text>
                <Text style={styles.taskStatus}>{row.statusText}</Text>
              </View>
              <Text style={styles.meta} numberOfLines={2}>
                {row.metaParts.join(" · ")}
              </Text>
              {row.summary ? <Text style={styles.summary}>{row.summary}</Text> : null}
            </View>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  shell: { flex: 1, backgroundColor: "#f5f7fa" },
  head: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: "#fff",
    borderBottomWidth: 1,
    borderBottomColor: "#e6ebf0",
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  title: { fontSize: 18, fontWeight: "700", color: "#1a1a1a" },
  sub: { marginTop: 2, color: "#6b7280", fontSize: 13 },
  headActions: { flexDirection: "row", alignItems: "center", gap: 14 },
  link: { color: "#2563eb", fontSize: 14 },
  banner: {
    margin: 12,
    padding: 12,
    borderRadius: 10,
    backgroundColor: "#fff7ed",
    borderWidth: 1,
    borderColor: "#fed7aa",
  },
  bannerText: { color: "#9a3412", fontSize: 14 },
  bannerMuted: { marginTop: 6, color: "#a16207", fontSize: 12 },
  error: { marginTop: 6, color: "#b91c1c", fontSize: 12 },
  sectionTitle: {
    marginHorizontal: 16,
    marginBottom: 8,
    fontSize: 15,
    fontWeight: "600",
    color: "#374151",
  },
  list: { paddingHorizontal: 12, paddingBottom: 24, gap: 8 },
  taskRow: {
    backgroundColor: "#fff",
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: "#e5e7eb",
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  identity: { alignItems: "center", gap: 4, maxWidth: 72 },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: "#6b5ea8",
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: "#fff", fontWeight: "700", fontSize: 18 },
  username: {
    maxWidth: 72,
    fontSize: 11,
    color: "#5c6b7a",
    textAlign: "center",
    fontWeight: "500",
  },
  roomBadge: {
    minWidth: 56,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: "#1f3b57",
    alignItems: "center",
  },
  roomMissing: { backgroundColor: "#d8dee6" },
  roomNumber: { color: "#fff", fontSize: 16, fontWeight: "800" },
  roomLabel: { color: "rgba(255,255,255,0.85)", fontSize: 11, marginTop: 2 },
  roomMissingText: { color: "#5c6b7a" },
  taskMain: { flex: 1, gap: 4, minWidth: 0 },
  taskTitle: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  name: { fontSize: 16, fontWeight: "600", color: "#111827" },
  branch: { fontSize: 16, fontWeight: "800", color: "#c2410c" },
  taskStatus: {
    fontSize: 12,
    color: "#1d4ed8",
    backgroundColor: "#dbeafe",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    overflow: "hidden",
  },
  meta: { color: "#6b7280", fontSize: 13 },
  summary: { color: "#374151", fontSize: 14, lineHeight: 20 },
  muted: { color: "#6b7280", fontSize: 13 },
});
