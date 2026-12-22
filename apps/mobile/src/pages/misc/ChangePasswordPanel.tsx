import { Pressable, Text, TextInput, View } from "react-native";
import { t, useChangePasswordPanel, type Session } from "@hotel/client-core";
import { miscStyles as s } from "./miscStyles";

export function ChangePasswordPanel(props: { session: Session; onBack?: () => void }) {
  const state = useChangePasswordPanel(props.session);

  if (state.isGuest) {
    return (
      <View style={s.card}>
        <Text style={s.cardTitle}>{state.title}</Text>
        <Text style={s.muted}>{state.guestNotice}</Text>
      </View>
    );
  }

  return (
    <View style={s.card}>
      {props.onBack ? (
        <Pressable onPress={props.onBack}>
          <Text style={s.link}>{t("← 返回个人设置")}</Text>
        </Pressable>
      ) : null}
      <Text style={s.cardTitle}>{state.title}</Text>
      <Text style={s.muted}>{state.description}</Text>
      <Text style={s.muted}>{t("当前密码")}</Text>
      <TextInput
        style={s.input}
        secureTextEntry
        value={state.currentPassword}
        onChangeText={state.setCurrentPassword}
        placeholder={t("当前密码")}
        autoCapitalize="none"
      />
      <Text style={s.muted}>{t("新密码")}</Text>
      <TextInput
        style={s.input}
        secureTextEntry
        value={state.newPassword}
        onChangeText={state.setNewPassword}
        placeholder={t("新密码（至少 {n} 位）", { n: state.minLength })}
        autoCapitalize="none"
      />
      <Text style={s.muted}>{t("确认新密码")}</Text>
      <TextInput
        style={s.input}
        secureTextEntry
        value={state.confirmPassword}
        onChangeText={state.setConfirmPassword}
        placeholder={t("再次输入新密码")}
        autoCapitalize="none"
      />
      {state.error ? <Text style={s.error}>{state.error}</Text> : null}
      {state.message ? <Text style={s.muted}>{state.message}</Text> : null}
      <Pressable
        style={[s.button, state.busy ? s.buttonDisabled : null]}
        onPress={() => void state.submit()}
        disabled={state.busy}
      >
        <Text style={s.buttonText}>{state.busy ? t("提交中…") : t("保存新密码")}</Text>
      </Pressable>
    </View>
  );
}
