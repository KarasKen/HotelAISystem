import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { t, useLoginForm, type Session } from "@hotel/client-core";
import { LanguageButton } from "./LanguagePicker";

/** 登录页：只负责布局与渲染，登录流程在 client-core 的 useLoginForm */
export function LoginScreen(props: { onEnter: (session: Session) => void; initialError?: string | null }) {
  const form = useLoginForm({
    onEnter: props.onEnter,
    initialError: props.initialError ?? null,
  });
  const { mode, setMode, fields, setField, busy, error } = form;

  return (
    <ScrollView contentContainerStyle={styles.login}>
      <View style={styles.topRow}>
        <Text style={styles.channel}>App</Text>
        <LanguageButton />
      </View>
      <Text style={styles.hero}>{t("酒店服务")}</Text>
      <Text style={styles.muted}>{t("同一个 App 登录，按身份显示对应功能。")}</Text>
      <View style={styles.modeRow}>
        <Pressable onPress={() => setMode("account")}>
          <Text style={mode === "account" ? styles.tabActive : styles.muted}>{t("账号登录")}</Text>
        </Pressable>
        <Pressable onPress={() => setMode("register")}>
          <Text style={mode === "register" ? styles.tabActive : styles.muted}>{t("注册酒店账号")}</Text>
        </Pressable>
        <Pressable onPress={() => setMode("guest")}>
          <Text style={mode === "guest" ? styles.tabActive : styles.muted}>{t("旅客入住码")}</Text>
        </Pressable>
      </View>
      {mode === "account" ? (
        <>
          <Text style={styles.muted}>{t("账号（必填）")}</Text>
          <TextInput
            style={styles.input}
            placeholder={t("账号")}
            value={fields.loginName}
            onChangeText={(v) => setField("loginName", v)}
            autoCapitalize="none"
          />
          <Text style={styles.muted}>{t("密码（必填）")}</Text>
          <TextInput
            style={styles.input}
            placeholder={t("密码")}
            value={fields.password}
            onChangeText={(v) => setField("password", v)}
            secureTextEntry
          />
          <Text style={styles.muted}>{t("酒店 ID（经理、服务员、AI 必填）")}</Text>
          <TextInput
            style={styles.input}
            placeholder={t("酒店 ID（经理、服务员、AI 填写）")}
            value={fields.hotelPublicId}
            onChangeText={(v) => setField("hotelPublicId", v)}
            autoCapitalize="none"
          />
          <Text style={styles.muted}>{t("酒店老板不用填写酒店 ID。酒店 ID 由系统分配，酒店账号可在组织页查看。")}</Text>
        </>
      ) : mode === "register" ? (
        <>
          <Text style={styles.muted}>
            {t("注册只创建酒店老板账号。酒店经理、服务员和 AI 账号由酒店内部生成。注册成功后，系统会分配酒店 ID，生成后不能修改。")}
          </Text>
          <Text style={styles.muted}>{t("登录账号（必填）")}</Text>
          <TextInput
            style={styles.input}
            placeholder={t("登录账号")}
            value={fields.loginName}
            onChangeText={(v) => setField("loginName", v)}
            autoCapitalize="none"
          />
          <Text style={styles.muted}>{t("密码（必填）")}</Text>
          <TextInput
            style={styles.input}
            placeholder={t("密码")}
            value={fields.password}
            onChangeText={(v) => setField("password", v)}
            secureTextEntry
          />
          <Text style={styles.muted}>{t("确认密码（必填）")}</Text>
          <TextInput
            style={styles.input}
            placeholder={t("确认密码")}
            value={fields.confirm}
            onChangeText={(v) => setField("confirm", v)}
            secureTextEntry
          />
          <Text style={styles.muted}>{t("老板姓名（可选，可稍后在账号设置里填写）")}</Text>
          <TextInput
            style={styles.input}
            placeholder={t("老板姓名")}
            value={fields.displayName}
            onChangeText={(v) => setField("displayName", v)}
          />
          <Text style={styles.muted}>{t("酒店名称（可选，可稍后在账号设置里填写）")}</Text>
          <TextInput
            style={styles.input}
            placeholder={t("酒店名称")}
            value={fields.hotelName}
            onChangeText={(v) => setField("hotelName", v)}
          />
        </>
      ) : (
        <>
          <Text style={styles.muted}>{t("一次性入住码（必填）")}</Text>
          <TextInput
            style={styles.input}
            placeholder={t("一次性入住码")}
            value={fields.code}
            onChangeText={(v) => setField("code", v)}
            autoCapitalize="none"
          />
          <Text style={styles.muted}>{t("称呼（可选）")}</Text>
          <TextInput
            style={styles.input}
            placeholder={t("称呼（可选）")}
            value={fields.label}
            onChangeText={(v) => setField("label", v)}
          />
        </>
      )}
      <Pressable style={styles.button} onPress={() => void form.submit()} disabled={busy}>
        <Text style={styles.buttonText}>{form.submitLabel}</Text>
      </Pressable>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  login: { padding: 24, gap: 12 },
  hero: { fontSize: 32, fontWeight: "700", color: "#1f3b57" },
  topRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  channel: { letterSpacing: 1, color: "#5c6b7a", marginBottom: 4 },
  muted: { color: "#5c6b7a" },
  tabActive: { color: "#1f3b57", fontWeight: "700" },
  modeRow: { flexDirection: "row", flexWrap: "wrap", gap: 16, marginTop: 8 },
  input: {
    backgroundColor: "white",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: "#d5dbe3",
  },
  button: { backgroundColor: "#1f3b57", borderRadius: 12, padding: 12, alignItems: "center" },
  buttonText: { color: "white", fontWeight: "600" },
  error: { color: "#9b2c2c" },
});
