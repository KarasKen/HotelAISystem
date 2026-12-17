import { Pressable, Text, TextInput, View } from "react-native";
import { useOrgBranchCreate, type Session } from "@hotel/client-core";
import { orgStyles as styles } from "./orgStyles";

/** 在分店内生成服务员 / 前台 / AI 账号（无外层卡片，由调用方包） */
export function BranchAccountCreate(props: {
  session: Session;
  onChanged?: () => void;
  /** 老板在分店模式下也可建本店下级 */
  allowOwnerBranchCreate?: boolean;
  branchIdOverride?: string | null;
}) {
  const state = useOrgBranchCreate(props.session, {
    allowOwnerBranchCreate: props.allowOwnerBranchCreate,
    branchIdOverride: props.branchIdOverride,
    onChanged: props.onChanged,
  });

  return (
    <>
      <Text style={styles.sectionTitle}>{state.title}</Text>
      <Text style={styles.muted}>{state.description}</Text>
      {state.showBranchPicker ? (
        <View style={styles.modeRow}>
          {state.branches.map((branch) => (
            <Pressable key={branch.branch_id} onPress={() => state.setBranchId(branch.branch_id)}>
              <Text style={state.branchId === branch.branch_id ? styles.tabActive : styles.muted}>
                {branch.display_name}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <View style={styles.modeRow}>
        {state.roleOptions.map((item) => (
          <Pressable key={item.id} onPress={() => state.setRole(item.id)}>
            <Text style={state.role === item.id ? styles.tabActive : styles.muted}>
              {item.shortLabel}
            </Text>
          </Pressable>
        ))}
      </View>
      {state.showAiOptions ? (
        <>
          <View style={styles.modeRow}>
            {state.aiKindOptions.map((item) => (
              <Pressable key={item.id} onPress={() => state.setAiKind(item.id)}>
                <Text style={state.aiKind === item.id ? styles.tabActive : styles.muted}>
                  {item.shortLabel}
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.muted}>对客音色</Text>
          <View style={styles.modeRow}>
            {state.voiceSpeakers.map((item) => (
              <Pressable key={item.id} onPress={() => state.setVoiceSpeaker(item.id)}>
                <Text style={state.voiceSpeaker === item.id ? styles.tabActive : styles.muted}>
                  {item.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </>
      ) : null}
      <TextInput
        style={styles.input}
        placeholder="名称"
        value={state.displayName}
        onChangeText={state.setDisplayName}
      />
      <TextInput
        style={styles.input}
        placeholder="登录账号"
        value={state.loginName}
        onChangeText={state.setLoginName}
        autoCapitalize="none"
      />
      <TextInput
        style={styles.input}
        placeholder="初始密码"
        value={state.password}
        onChangeText={state.setPassword}
        secureTextEntry
      />
      <Pressable style={styles.button} disabled={state.busy} onPress={() => void state.submit()}>
        <Text style={styles.buttonText}>生成账号</Text>
      </Pressable>
      {state.message ? <Text>{state.message}</Text> : null}
      {state.error ? <Text style={styles.error}>{state.error}</Text> : null}
    </>
  );
}
