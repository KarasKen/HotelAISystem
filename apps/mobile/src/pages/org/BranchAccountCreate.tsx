import { Pressable, Text, TextInput, View } from "react-native";
import { useOrgBranchCreate, type Session } from "@hotel/client-core";
import { AiVoicePicker } from "./AiVoicePicker";
import { Field } from "./Field";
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
        <Field label="分店">
          <View style={styles.modeRow}>
            {state.branches.map((branch) => (
              <Pressable key={branch.branch_id} onPress={() => state.setBranchId(branch.branch_id)}>
                <Text style={state.branchId === branch.branch_id ? styles.tabActive : styles.muted}>
                  {branch.display_name}
                </Text>
              </Pressable>
            ))}
          </View>
        </Field>
      ) : null}
      <Field label="账号类型">
        <View style={styles.modeRow}>
          {state.roleOptions.map((item) => (
            <Pressable key={item.id} onPress={() => state.setRole(item.id)}>
              <Text style={state.role === item.id ? styles.tabActive : styles.muted}>
                {item.shortLabel}
              </Text>
            </Pressable>
          ))}
        </View>
      </Field>
      {state.showAiOptions ? (
        <Field label="AI 类型">
          <View style={styles.modeRow}>
            {state.aiKindOptions.map((item) => (
              <Pressable key={item.id} onPress={() => state.setAiKind(item.id)}>
                <Text style={state.aiKind === item.id ? styles.tabActive : styles.muted}>
                  {item.shortLabel}
                </Text>
              </Pressable>
            ))}
          </View>
        </Field>
      ) : null}
      <Field label="名称">
        <TextInput style={styles.input} value={state.displayName} onChangeText={state.setDisplayName} />
      </Field>
      <Field label="登录账号">
        <TextInput
          style={styles.input}
          value={state.loginName}
          onChangeText={state.setLoginName}
          autoCapitalize="none"
        />
      </Field>
      <Field label="初始密码（至少 6 位）">
        <TextInput
          style={styles.input}
          value={state.password}
          onChangeText={state.setPassword}
          secureTextEntry
        />
      </Field>
      {state.showAiOptions ? (
        <>
          <Field label="年龄（岁）">
            <TextInput
              style={styles.input}
              value={state.aiProfile.age}
              onChangeText={(v) => state.setAiProfileField("age", v.replace(/[^0-9]/g, ""))}
              keyboardType="number-pad"
              maxLength={3}
            />
          </Field>
          <Field label="性别">
            <View style={styles.modeRow}>
              {state.genderOptions.map((item) => (
                <Pressable key={item.id} onPress={() => state.setAiProfileField("gender", item.id)}>
                  <Text
                    style={state.aiProfile.gender === item.id ? styles.tabActive : styles.muted}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </Field>
          <Field label="身高（厘米）">
            <TextInput
              style={styles.input}
              value={state.aiProfile.heightCm}
              onChangeText={(v) => state.setAiProfileField("heightCm", v.replace(/[^0-9]/g, ""))}
              keyboardType="number-pad"
              maxLength={3}
            />
          </Field>
          <Field label="性格">
            <TextInput
              style={styles.input}
              placeholder="例如：温柔耐心、爱笑、做事细致"
              value={state.aiProfile.personality}
              onChangeText={(v) => state.setAiProfileField("personality", v)}
              maxLength={200}
            />
          </Field>
          {state.showRoomNumber ? (
            <Field label="房间号">
              <TextInput
                style={styles.input}
                placeholder="例如：1208"
                value={state.aiProfile.roomNumber}
                onChangeText={(v) => state.setAiProfileField("roomNumber", v)}
                maxLength={32}
                autoCapitalize="none"
              />
            </Field>
          ) : null}
          <AiVoicePicker
            picker={state.voicePicker}
            value={state.voiceSpeaker}
            onChange={state.setVoiceSpeaker}
          />
        </>
      ) : null}
      <Pressable style={styles.button} disabled={state.busy} onPress={() => void state.submit()}>
        <Text style={styles.buttonText}>生成账号</Text>
      </Pressable>
      {state.message ? <Text>{state.message}</Text> : null}
      {state.error ? <Text style={styles.error}>{state.error}</Text> : null}
    </>
  );
}
