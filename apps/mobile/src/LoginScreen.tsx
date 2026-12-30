import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { t, useLoginForm, type Session } from "@hotel/client-core";
import { LanguageButton } from "./LanguagePicker";

/** 登录页：只负责布局与渲染，登录流程在 client-core 的 useLoginForm */
export function LoginScreen(props: {
  onEnter: (session: Session) => void;
  initialError?: string | null;
  brandIconUrl?: string | null;
}) {
  const form = useLoginForm({
    onEnter: props.onEnter,
    initialError: props.initialError ?? null,
  });
  const { mode, setMode, fields, setField, busy, error, notice, savedLogins } = form;

  return (
    <ScrollView contentContainerStyle={styles.login}>
      <View style={styles.topRow}>
        <Text style={styles.channel}>App</Text>
        <LanguageButton />
      </View>
      {props.brandIconUrl ? <Image source={{ uri: props.brandIconUrl }} style={styles.brandIcon} /> : null}
      <Text style={styles.hero}>{t("酒店服务")}</Text>
      <Text style={styles.muted}>{t("同一个 App 登录，按身份显示对应功能。")}</Text>
      <View style={styles.modeRow}>
        <Pressable onPress={() => setMode("account")}>
          <Text style={mode === "account" ? styles.tabActive : styles.muted}>{t("账号登录")}</Text>
        </Pressable>
        <Pressable onPress={() => setMode("otp")}>
          <Text style={mode === "otp" ? styles.tabActive : styles.muted}>{t("验证码登录")}</Text>
        </Pressable>
        <Pressable onPress={() => setMode("register")}>
          <Text style={mode === "register" ? styles.tabActive : styles.muted}>{t("注册酒店账号")}</Text>
        </Pressable>
        <Pressable onPress={() => setMode("recover")}>
          <Text style={mode === "recover" ? styles.tabActive : styles.muted}>{t("找回密码")}</Text>
        </Pressable>
        <Pressable onPress={() => setMode("guest")}>
          <Text style={mode === "guest" ? styles.tabActive : styles.muted}>{t("旅客入住码")}</Text>
        </Pressable>
      </View>
      {mode === "account" ? (
        <>
          {savedLogins.length ? (
            <View style={styles.savedBox}>
              <Text style={styles.muted}>{t("本机已保存的账号")}</Text>
              <Text style={styles.muted}>{t("点选一套即可填入账号、密码和酒店 ID")}</Text>
              {savedLogins.map((item) => (
                <View key={item.id} style={styles.savedRow}>
                  <Pressable style={styles.savedPick} onPress={() => form.applySavedLogin(item.id)}>
                    <Text style={styles.savedName}>{item.loginName}</Text>
                    {item.hotelPublicId ? (
                      <Text style={styles.muted}>
                        {t("酒店 ID")} {item.hotelPublicId}
                      </Text>
                    ) : null}
                  </Pressable>
                  <Pressable onPress={() => void form.forgetSavedLogin(item.id)}>
                    <Text style={styles.savedForget}>{t("删除")}</Text>
                  </Pressable>
                </View>
              ))}
            </View>
          ) : null}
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
        </>
      ) : mode === "otp" ? (
        <>
          <Text style={styles.muted}>{t("酒店老板可用已验证手机号收取验证码登录。")}</Text>
          <TextInput
            style={styles.input}
            placeholder="+14155552671"
            value={fields.otpPhone}
            onChangeText={(v) => setField("otpPhone", v)}
            autoCapitalize="none"
          />
          <Pressable onPress={() => void form.sendOtpCode()} disabled={busy}>
            <Text style={styles.tabActive}>{t("发送验证码")}</Text>
          </Pressable>
          <TextInput
            style={styles.input}
            placeholder={t("验证码")}
            value={fields.otpCode}
            onChangeText={(v) => setField("otpCode", v)}
          />
        </>
      ) : mode === "register" ? (
        <>
          <Text style={styles.muted}>
            {t("注册只创建酒店老板账号。请填写国际邮箱和带国家区号的手机号。验证码可以现在填，也可以注册后在个人设置里再绑定。没有免费试用，开通后按订阅、按量或综合付费。")}
          </Text>
          <TextInput
            style={styles.input}
            placeholder={t("国际邮箱")}
            value={fields.email}
            onChangeText={(v) => setField("email", v)}
            autoCapitalize="none"
          />
          <TextInput
            style={styles.input}
            placeholder="+14155552671"
            value={fields.phone}
            onChangeText={(v) => setField("phone", v)}
            autoCapitalize="none"
          />
          <Pressable onPress={() => void form.sendRegisterCodes()} disabled={busy}>
            <Text style={styles.tabActive}>{t("发送邮箱和短信验证码")}</Text>
          </Pressable>
          <TextInput
            style={styles.input}
            placeholder={t("邮箱验证码（可选）")}
            value={fields.emailCode}
            onChangeText={(v) => setField("emailCode", v)}
          />
          <TextInput
            style={styles.input}
            placeholder={t("短信验证码（可选）")}
            value={fields.phoneCode}
            onChangeText={(v) => setField("phoneCode", v)}
          />
          <TextInput
            style={styles.input}
            placeholder={t("密码")}
            value={fields.password}
            onChangeText={(v) => setField("password", v)}
            secureTextEntry
          />
          <TextInput
            style={styles.input}
            placeholder={t("确认密码")}
            value={fields.confirm}
            onChangeText={(v) => setField("confirm", v)}
            secureTextEntry
          />
          <TextInput
            style={styles.input}
            placeholder={t("老板姓名")}
            value={fields.displayName}
            onChangeText={(v) => setField("displayName", v)}
          />
          <TextInput
            style={styles.input}
            placeholder={t("酒店名称")}
            value={fields.hotelName}
            onChangeText={(v) => setField("hotelName", v)}
          />
        </>
      ) : mode === "recover" ? (
        <>
          <Text style={styles.muted}>{t("用已验证的邮箱或手机号找回酒店老板账号。")}</Text>
          <View style={styles.modeRow}>
            <Pressable onPress={() => setField("recoverChannel", "email")}>
              <Text style={fields.recoverChannel === "email" ? styles.tabActive : styles.muted}>{t("邮箱")}</Text>
            </Pressable>
            <Pressable onPress={() => setField("recoverChannel", "sms")}>
              <Text style={fields.recoverChannel === "sms" ? styles.tabActive : styles.muted}>{t("手机号")}</Text>
            </Pressable>
          </View>
          <TextInput
            style={styles.input}
            placeholder={fields.recoverChannel === "email" ? t("邮箱") : "+14155552671"}
            value={fields.recoverTarget}
            onChangeText={(v) => setField("recoverTarget", v)}
            autoCapitalize="none"
          />
          <Pressable onPress={() => void form.sendRecoverCode()} disabled={busy}>
            <Text style={styles.tabActive}>{t("发送验证码")}</Text>
          </Pressable>
          <TextInput
            style={styles.input}
            placeholder={t("验证码")}
            value={fields.recoverCode}
            onChangeText={(v) => setField("recoverCode", v)}
          />
          <TextInput
            style={styles.input}
            placeholder={t("新密码")}
            value={fields.newPassword}
            onChangeText={(v) => setField("newPassword", v)}
            secureTextEntry
          />
          <TextInput
            style={styles.input}
            placeholder={t("确认密码")}
            value={fields.newPasswordConfirm}
            onChangeText={(v) => setField("newPasswordConfirm", v)}
            secureTextEntry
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
      {notice ? <Text style={styles.muted}>{notice}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  login: { padding: 24, gap: 12 },
  brandIcon: { width: 72, height: 72, borderRadius: 16 },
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
  savedBox: { gap: 8 },
  savedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "white",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#d5dbe3",
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  savedPick: { flex: 1, gap: 2 },
  savedName: { color: "#1f3b57", fontWeight: "700" },
  savedForget: { color: "#9b2c2c" },
});
