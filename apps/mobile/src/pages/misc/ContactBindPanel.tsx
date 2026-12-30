import { Pressable, Text, TextInput, View } from "react-native";
import { t, useContactBindPanel, type Session } from "@hotel/client-core";
import { miscStyles as s } from "./miscStyles";

export function ContactBindPanel(props: { session: Session }) {
  const state = useContactBindPanel(props.session);
  if (!state.visible) return null;

  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{t("绑定手机和邮箱")}</Text>
      <Text style={s.muted}>
        {t("绑定并验证后，可用于验证码登录、找回密码等安全功能。注册时如果没填验证码，可以在这里补上。")}
      </Text>
      <Text style={s.muted}>{t("国际邮箱")}</Text>
      <TextInput
        style={s.input}
        value={state.email}
        onChangeText={state.setEmail}
        autoCapitalize="none"
        placeholder={t("国际邮箱")}
      />
      <Text style={s.muted}>
        {state.emailVerified ? t("邮箱已验证") : t("邮箱尚未验证")}
        {state.currentEmail ? ` · ${state.currentEmail}` : ""}
      </Text>
      <Pressable style={s.button} disabled={state.busy} onPress={() => void state.sendEmailCode()}>
        <Text style={s.buttonText}>{t("发送邮箱验证码")}</Text>
      </Pressable>
      <TextInput
        style={s.input}
        value={state.emailCode}
        onChangeText={state.setEmailCode}
        placeholder={t("邮箱验证码")}
        autoCapitalize="none"
      />
      <Pressable style={s.button} disabled={state.busy} onPress={() => void state.bindEmail()}>
        <Text style={s.buttonText}>{t("绑定邮箱")}</Text>
      </Pressable>
      <Text style={s.muted}>{t("手机号")}</Text>
      <TextInput
        style={s.input}
        value={state.phone}
        onChangeText={state.setPhone}
        autoCapitalize="none"
        placeholder="+14155552671"
      />
      <Text style={s.muted}>
        {state.phoneVerified ? t("手机号已验证") : t("手机号尚未验证")}
        {state.currentPhone ? ` · ${state.currentPhone}` : ""}
      </Text>
      <Pressable style={s.button} disabled={state.busy} onPress={() => void state.sendPhoneCode()}>
        <Text style={s.buttonText}>{t("发送短信验证码")}</Text>
      </Pressable>
      <TextInput
        style={s.input}
        value={state.phoneCode}
        onChangeText={state.setPhoneCode}
        placeholder={t("短信验证码")}
        autoCapitalize="none"
      />
      <Pressable style={s.button} disabled={state.busy} onPress={() => void state.bindPhone()}>
        <Text style={s.buttonText}>{t("绑定手机")}</Text>
      </Pressable>
      {state.error ? <Text style={s.error}>{state.error}</Text> : null}
      {state.notice ? <Text style={s.muted}>{state.notice}</Text> : null}
    </View>
  );
}
