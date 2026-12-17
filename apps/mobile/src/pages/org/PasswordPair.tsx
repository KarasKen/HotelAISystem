import { Pressable, Text, TextInput } from "react-native";
import type { PasswordFieldsState } from "@hotel/client-core";
import { Field } from "./Field";
import { orgStyles as styles } from "./orgStyles";

/** 创建账号时的「初始密码 + 确认密码 + 显示/隐藏」。逻辑在 usePasswordFields。 */
export function PasswordPair(props: { fields: PasswordFieldsState; label?: string }) {
  const { fields, label = "初始密码" } = props;
  return (
    <>
      <Field label={`${label}（至少 6 位）`}>
        <TextInput
          style={styles.input}
          value={fields.password}
          onChangeText={fields.setPassword}
          secureTextEntry={!fields.visible}
          autoCapitalize="none"
          autoCorrect={false}
        />
      </Field>
      <Field label="确认密码">
        <TextInput
          style={styles.input}
          value={fields.confirmPassword}
          onChangeText={fields.setConfirmPassword}
          secureTextEntry={!fields.visible}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="再输入一次初始密码"
        />
      </Field>
      <Pressable onPress={fields.toggleVisible}>
        <Text style={styles.link}>{fields.toggleLabel}</Text>
      </Pressable>
      {fields.liveHint ? <Text style={styles.error}>{fields.liveHint}</Text> : null}
    </>
  );
}
