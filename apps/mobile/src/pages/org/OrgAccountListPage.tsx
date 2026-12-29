import { Pressable, Text, TextInput, View } from "react-native";
import {
  t,
  useOrgAccountList,
  type OrgAccountChildGroupView,
  type OrgAccountGroupView,
  type OrgAccountListState,
  type Session,
} from "@hotel/client-core";
import { Avatar } from "../../Avatar";
import { AccountOrgEditor } from "./AccountOrgEditor";
import { AiAccountEditor } from "./AiAccountEditor";
import { orgStyles as styles } from "./orgStyles";

function AccountRows(props: {
  state: OrgAccountListState;
  rows: OrgAccountGroupView["rows"];
}) {
  const { state, rows } = props;
  return (
    <>
      {rows.map((row) => (
        <View key={row.id} style={styles.accountRow}>
          <View style={styles.accountMain}>
            <Avatar
              url={state.avatarUrlOf(row.avatarId)}
              text={row.avatar}
              style={styles.accountAvatar}
              offline={row.offline}
            />
            <View style={styles.accountMeta}>
              <Text style={styles.settingsItemTitle}>{row.title}</Text>
              <Text style={styles.muted}>{row.subtitle}</Text>
              {row.aiSummary ? <Text style={styles.muted}>{row.aiSummary}</Text> : null}
            </View>
          </View>
          {row.noActions ? (
            <Text style={styles.muted}>{t("当前账号")}</Text>
          ) : (
            <View style={styles.actionStrip}>
              {row.canEdit ? (
                <Pressable
                  style={styles.actionChip}
                  disabled={state.busy}
                  onPress={() => state.startEdit(row.account)}
                >
                  <Text style={styles.actionChipText}>{t("编辑")}</Text>
                </Pressable>
              ) : null}
              {!row.actionsInEditor && row.canResetPassword ? (
                <Pressable
                  style={styles.actionChip}
                  disabled={state.busy}
                  onPress={() => void state.resetPassword(row.account)}
                >
                  <Text style={styles.actionChipText}>{t("重置密码")}</Text>
                </Pressable>
              ) : null}
              {!row.actionsInEditor && row.canResetCredentials ? (
                <Pressable
                  style={styles.actionChip}
                  disabled={state.busy}
                  onPress={() => void state.resetCredentials(row.account)}
                >
                  <Text style={styles.actionChipText}>{t("重置账号")}</Text>
                </Pressable>
              ) : null}
              {!row.actionsInEditor && row.canDelete ? (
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
          {state.editingId === row.id && row.canEditAi ? (
            <AiAccountEditor
              account={row.account}
              onSaved={state.onEditSaved}
              onClose={state.closeEdit}
            />
          ) : null}
        </View>
      ))}
    </>
  );
}

function ChildGroup(props: {
  state: OrgAccountListState;
  child: OrgAccountChildGroupView;
}) {
  const { state, child } = props;
  return (
    <View style={[styles.accountGroup, styles.accountGroupNested]}>
      <Pressable style={styles.accountGroupHead} onPress={() => state.toggleGroup(child.key)}>
        <Text style={styles.settingsItemTitle}>
          {child.collapsed ? "▸" : "▾"} {child.title}
        </Text>
        <Text style={styles.muted}>{t("{count} 人", { count: child.count })}</Text>
      </Pressable>
      {child.collapsed ? null : <AccountRows state={state} rows={child.rows} />}
    </View>
  );
}

/** 酒店内账号列表：搜索 / 副总层级分组 / 分页 / 编辑与重置删除 */
export function OrgAccountListPage(props: {
  session: Session;
  onBack: () => void;
  branchIdFilter?: string | undefined;
}) {
  const state = useOrgAccountList(props.session, { branchIdFilter: props.branchIdFilter });

  if (state.editingAccount?.can_edit_org) {
    return (
      <AccountOrgEditor
        session={props.session}
        account={state.editingAccount}
        onSaved={state.onEditSaved}
        onClose={state.closeEdit}
        onDeleted={state.onEditSaved}
        resetPassword={state.resetPassword}
        resetCredentials={state.resetCredentials}
        removeAccount={state.removeAccount}
      />
    );
  }

  return (
    <View style={styles.card}>
      <Pressable onPress={props.onBack}>
        <Text style={styles.link}>{t("← 返回组织与账号")}</Text>
      </Pressable>
      <Text style={styles.cardTitle}>{state.title}</Text>
      <Text style={styles.muted}>{state.description}</Text>
      {state.extraNote ? <Text style={styles.muted}>{state.extraNote}</Text> : null}
      <TextInput
        style={styles.input}
        placeholder={t("搜索{target}", { target: state.searchPlaceholder })}
        value={state.query}
        onChangeText={state.setQuery}
        autoCapitalize="none"
      />
      {state.error ? <Text style={styles.error}>{state.error}</Text> : null}
      {state.message ? <Text style={styles.muted}>{state.message}</Text> : null}
      {state.groups.map((group) => (
        <View key={group.key} style={styles.accountGroup}>
          <Pressable style={styles.accountGroupHead} onPress={() => state.toggleGroup(group.key)}>
            <Text style={styles.settingsItemTitle}>
              {group.collapsed ? "▸" : "▾"} {group.title}
            </Text>
            <Text style={styles.muted}>{t("{count} 人", { count: group.count })}</Text>
          </Pressable>
          {group.collapsed ? null : (
            <>
              <AccountRows state={state} rows={group.rows} />
              {group.children.map((child) => (
                <ChildGroup key={child.key} state={state} child={child} />
              ))}
            </>
          )}
        </View>
      ))}
      {!state.hasResults && !state.error ? <Text style={styles.muted}>{state.emptyText}</Text> : null}
      {state.hasResults ? (
        <View style={styles.pager}>
          <Pressable disabled={!state.canPrev} onPress={state.prevPage}>
            <Text style={state.canPrev ? styles.link : styles.muted}>{t("上一页")}</Text>
          </Pressable>
          <View style={styles.pagerJump}>
            <Text style={styles.muted}>{t("第")}</Text>
            <TextInput
              style={styles.pagerInput}
              value={state.pageInput}
              onChangeText={state.setPageInput}
              onBlur={() => state.goToPage(state.pageInput)}
              onSubmitEditing={() => state.goToPage(state.pageInput)}
              keyboardType="number-pad"
              returnKeyType="done"
              selectTextOnFocus
            />
            <Text style={styles.muted}>{t("/ {total} 页", { total: state.totalPages })}</Text>
            <Pressable onPress={() => state.goToPage(state.pageInput)}>
              <Text style={styles.link}>{t("跳转")}</Text>
            </Pressable>
            <Text style={styles.muted}>{t("共 {count} 人", { count: state.totalCount })}</Text>
          </View>
          <Pressable disabled={!state.canNext} onPress={state.nextPage}>
            <Text style={state.canNext ? styles.link : styles.muted}>{t("下一页")}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}
