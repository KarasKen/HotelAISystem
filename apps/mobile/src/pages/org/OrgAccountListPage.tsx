import { Pressable, Text, TextInput, View } from "react-native";
import { useOrgAccountList, type Session } from "@hotel/client-core";
import { AiAccountEditor } from "./AiAccountEditor";
import { orgStyles as styles } from "./orgStyles";

/** 酒店内账号列表：搜索 / 分店分组 / 分页 / 重置与删除 */
export function OrgAccountListPage(props: {
  session: Session;
  onBack: () => void;
  branchIdFilter?: string | undefined;
}) {
  const state = useOrgAccountList(props.session, { branchIdFilter: props.branchIdFilter });

  return (
    <View style={styles.card}>
      <Pressable onPress={props.onBack}>
        <Text style={styles.link}>← 返回组织与账号</Text>
      </Pressable>
      <Text style={styles.cardTitle}>{state.title}</Text>
      <Text style={styles.muted}>{state.description}</Text>
      {state.extraNote ? <Text style={styles.muted}>{state.extraNote}</Text> : null}
      <TextInput
        style={styles.input}
        placeholder={`搜索${state.searchPlaceholder}`}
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
              {group.collapsed ? "▸" : "▾"} {group.key}
            </Text>
            <Text style={styles.muted}>{group.count} 人</Text>
          </Pressable>
          {group.collapsed
            ? null
            : group.rows.map((row) => (
                <View key={row.id} style={styles.accountRow}>
                  <View style={styles.accountMain}>
                    <View style={styles.accountAvatar}>
                      <Text style={styles.accountAvatarText}>{row.avatar}</Text>
                    </View>
                    <View style={styles.accountMeta}>
                      <Text style={styles.settingsItemTitle}>{row.title}</Text>
                      <Text style={styles.muted}>{row.subtitle}</Text>
                      {row.aiSummary ? <Text style={styles.muted}>{row.aiSummary}</Text> : null}
                    </View>
                  </View>
                  {row.noActions ? (
                    <Text style={styles.muted}>当前账号</Text>
                  ) : (
                    <View style={styles.actionStrip}>
                      {row.canEditAi ? (
                        <Pressable
                          style={styles.actionChip}
                          disabled={state.busy}
                          onPress={() => state.startEdit(row.account)}
                        >
                          <Text style={styles.actionChipText}>编辑</Text>
                        </Pressable>
                      ) : null}
                      {row.canResetPassword ? (
                        <Pressable
                          style={styles.actionChip}
                          disabled={state.busy}
                          onPress={() => void state.resetPassword(row.account)}
                        >
                          <Text style={styles.actionChipText}>重置密码</Text>
                        </Pressable>
                      ) : null}
                      {row.canResetCredentials ? (
                        <Pressable
                          style={styles.actionChip}
                          disabled={state.busy}
                          onPress={() => void state.resetCredentials(row.account)}
                        >
                          <Text style={styles.actionChipText}>重置账号</Text>
                        </Pressable>
                      ) : null}
                      {row.canDelete ? (
                        <Pressable
                          style={[styles.actionChip, styles.actionChipDanger]}
                          disabled={state.busy}
                          onPress={() => void state.removeAccount(row.account)}
                        >
                          <Text style={styles.actionChipTextDanger}>删除</Text>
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
        </View>
      ))}
      {!state.hasResults && !state.error ? <Text style={styles.muted}>{state.emptyText}</Text> : null}
      {state.hasResults ? (
        <View style={styles.pager}>
          <Pressable disabled={!state.canPrev} onPress={state.prevPage}>
            <Text style={state.canPrev ? styles.link : styles.muted}>上一页</Text>
          </Pressable>
          <View style={styles.pagerJump}>
            <Text style={styles.muted}>第</Text>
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
            <Text style={styles.muted}>/ {state.totalPages} 页</Text>
            <Pressable onPress={() => state.goToPage(state.pageInput)}>
              <Text style={styles.link}>跳转</Text>
            </Pressable>
            <Text style={styles.muted}>共 {state.totalCount} 人</Text>
          </View>
          <Pressable disabled={!state.canNext} onPress={state.nextPage}>
            <Text style={state.canNext ? styles.link : styles.muted}>下一页</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}
