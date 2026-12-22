import { Pressable, Text, TextInput, View } from "react-native";
import { t, useOrgPlatformAccounts, type Session } from "@hotel/client-core";
import { Field } from "./Field";
import { PasswordPair } from "./PasswordPair";
import { orgStyles as styles } from "./orgStyles";

/** 平台账号（运营 / 子运营）管理 */
export function PlatformAccountsPanel(props: { session: Session }) {
  const state = useOrgPlatformAccounts(props.session);
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{state.title}</Text>
      <Text style={styles.muted}>{state.description}</Text>
      {state.error ? <Text style={styles.error}>{state.error}</Text> : null}
      {state.message ? <Text style={styles.muted}>{state.message}</Text> : null}
      {state.canCreate ? (
        <>
          <Text style={styles.sectionTitle}>{state.createTitle}</Text>
          <Field label={t("姓名")}>
            <TextInput
              style={styles.input}
              value={state.displayName}
              onChangeText={state.setDisplayName}
            />
          </Field>
          <Field label={t("登录账号")}>
            <TextInput
              style={styles.input}
              value={state.loginName}
              onChangeText={state.setLoginName}
              autoCapitalize="none"
            />
          </Field>
          <PasswordPair fields={state.passwordFields} />
          <Pressable style={styles.button} disabled={state.busy} onPress={() => void state.submit()}>
            <Text style={styles.buttonText}>{t("创建")}</Text>
          </Pressable>
        </>
      ) : null}
      {state.rows.map((row) => (
        <View key={row.id} style={styles.accountRow}>
          <Text style={styles.settingsItemTitle}>
            {row.name} · {row.roleText}
          </Text>
          <Text style={styles.muted}>
            {row.loginName} · {row.statusText}
          </Text>
          {row.noActions ? (
            <Text style={styles.muted}>—</Text>
          ) : (
            <View style={styles.actionStrip}>
              {row.canResetPassword ? (
                <Pressable
                  style={styles.actionChip}
                  disabled={state.busy}
                  onPress={() => void state.resetPassword(row.account)}
                >
                  <Text style={styles.actionChipText}>{t("重置密码")}</Text>
                </Pressable>
              ) : null}
              {row.canResetLogin ? (
                <Pressable
                  style={styles.actionChip}
                  disabled={state.busy}
                  onPress={() => void state.resetLogin(row.account)}
                >
                  <Text style={styles.actionChipText}>{t("重置账号")}</Text>
                </Pressable>
              ) : null}
              {row.canDelete ? (
                <Pressable
                  style={[styles.actionChip, styles.actionChipDanger]}
                  disabled={state.busy}
                  onPress={() => void state.removeAccount(row.account)}
                >
                  <Text style={styles.actionChipTextDanger}>{t("删除")}</Text>
                </Pressable>
              ) : null}
            </View>
          )}
        </View>
      ))}
    </View>
  );
}
