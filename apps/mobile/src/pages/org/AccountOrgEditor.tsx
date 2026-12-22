import { Pressable, Text, View } from "react-native";
import { t, useOrgAccountEditor, type OrgManagedAccount, type Session } from "@hotel/client-core";
import { orgStyles as styles } from "./orgStyles";

/** 老板编辑副总管辖 / 经理归属副总；含重置与删除 */
export function AccountOrgEditor(props: {
  session: Session;
  account: OrgManagedAccount;
  onSaved: (message: string) => void;
  onClose: () => void;
  onDeleted: (message: string) => void;
  resetPassword: (row: OrgManagedAccount) => Promise<void>;
  resetCredentials: (row: OrgManagedAccount) => Promise<void>;
  removeAccount: (row: OrgManagedAccount) => Promise<boolean>;
}) {
  const state = useOrgAccountEditor(props.session, props.account, {
    onSaved: props.onSaved,
    onClose: props.onClose,
    onDeleted: props.onDeleted,
    resetPassword: props.resetPassword,
    resetCredentials: props.resetCredentials,
    removeAccount: props.removeAccount,
  });

  return (
    <View style={styles.card}>
      <Pressable onPress={state.close}>
        <Text style={styles.link}>{t("← 返回账号列表")}</Text>
      </Pressable>
      <Text style={styles.cardTitle}>{state.headline}</Text>
      <Text style={styles.muted}>{state.subtitle}</Text>
      {state.error ? <Text style={styles.error}>{state.error}</Text> : null}
      {state.message ? <Text style={styles.muted}>{state.message}</Text> : null}

      {state.isVp ? (
        <View style={{ gap: 8, marginTop: 12 }}>
          <Text style={styles.sectionTitle}>{t("负责的分店与经理")}</Text>
          <Text style={styles.muted}>{t("每个分店对应一位酒店经理。勾选即划入该副总管辖。")}</Text>
          {!state.loaded ? <Text style={styles.muted}>{t("加载中…")}</Text> : null}
          {state.managers.map((row) => {
            const checked = state.selectedBranchIds.includes(row.branch_id);
            const otherVp =
              row.managed_by_account_id && row.managed_by_account_id !== props.account.id
                ? row.managed_by_display_name?.trim() || t("其他副总")
                : "";
            return (
              <Pressable key={row.branch_id} onPress={() => state.toggleBranch(row.branch_id)}>
                <Text>
                  {checked ? "☑" : "☐"} {row.branch_display_name} · {row.display_name}
                  {otherVp ? t("（现属副总 {name}）", { name: otherVp }) : ""}
                </Text>
              </Pressable>
            );
          })}
          <Pressable
            style={styles.button}
            disabled={state.busy || !state.loaded}
            onPress={() => void state.saveVpScope()}
          >
            <Text style={styles.buttonText}>{t("保存管辖范围")}</Text>
          </Pressable>
        </View>
      ) : null}

      {state.isManager ? (
        <View style={{ gap: 8, marginTop: 12 }}>
          <Text style={styles.sectionTitle}>{t("归属副总")}</Text>
          <Text style={styles.muted}>{t("经理即分店；点选后划入对应副总管辖。")}</Text>
          <Pressable
            accessibilityRole="radio"
            accessibilityState={{ selected: !state.selectedVpId }}
            hitSlop={8}
            style={{ paddingVertical: 8 }}
            onPress={() => state.setSelectedVpId("")}
          >
            <Text>{!state.selectedVpId ? "●" : "○"} {t("不归属副总（仅老板管辖）")}</Text>
          </Pressable>
          {state.vps.map((vp) => (
            <Pressable
              key={vp.id}
              accessibilityRole="radio"
              accessibilityState={{ selected: state.selectedVpId === vp.id }}
              hitSlop={8}
              style={{ paddingVertical: 8 }}
              onPress={() => state.setSelectedVpId(vp.id)}
            >
              <Text>
                {state.selectedVpId === vp.id ? "●" : "○"} {vp.display_name}
                {vp.login_name ? ` · ${vp.login_name}` : ""}
              </Text>
            </Pressable>
          ))}
          <Pressable
            style={styles.button}
            disabled={state.busy || !state.loaded}
            onPress={() => void state.saveManagerVp()}
          >
            <Text style={styles.buttonText}>{t("保存归属")}</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={{ gap: 8, marginTop: 16 }}>
        <Text style={styles.sectionTitle}>{t("账号操作")}</Text>
        <View style={styles.actionStrip}>
          {state.canResetPassword ? (
            <Pressable
              style={styles.actionChip}
              disabled={state.busy}
              onPress={() => void state.resetPassword()}
            >
              <Text style={styles.actionChipText}>{t("重置密码")}</Text>
            </Pressable>
          ) : null}
          {state.canResetCredentials ? (
            <Pressable
              style={styles.actionChip}
              disabled={state.busy}
              onPress={() => void state.resetCredentials()}
            >
              <Text style={styles.actionChipText}>{t("重置账号")}</Text>
            </Pressable>
          ) : null}
          {state.canDelete ? (
            <Pressable
              style={[styles.actionChip, styles.actionChipDanger]}
              disabled={state.busy}
              onPress={() => void state.removeAccount()}
            >
              <Text style={styles.actionChipTextDanger}>{t("删除")}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}
