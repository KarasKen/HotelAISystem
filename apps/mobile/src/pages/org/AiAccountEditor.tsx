import { Pressable, Text, TextInput, View } from "react-native";
import { useOrgAiEditor, type OrgManagedAccount } from "@hotel/client-core";
import { AiAvatarField } from "./AiAvatarField";
import { AiVoicePicker } from "./AiVoicePicker";
import { Field } from "./Field";
import { orgStyles as styles } from "./orgStyles";

/** 编辑已有 AI 账号：名称 / 音色 / 年龄 / 性别 / 身高 / 性格 / 房间号 */
export function AiAccountEditor(props: {
  account: OrgManagedAccount;
  onSaved: (message: string) => void;
  onClose: () => void;
}) {
  const state = useOrgAiEditor(props.account, { onSaved: props.onSaved, onClose: props.onClose });

  return (
    <View style={styles.editorCard}>
      <Text style={styles.settingsItemTitle}>{state.title}</Text>
      <Text style={styles.muted}>AI 类型：{state.kindLabel}（创建后不可修改）</Text>
      <Field label="名称">
        <TextInput
          style={styles.input}
          value={state.displayName}
          onChangeText={state.setDisplayName}
        />
      </Field>
      <Field label="年龄（岁）">
        <TextInput
          style={styles.input}
          value={state.profile.age}
          onChangeText={(v) => state.setProfileField("age", v.replace(/[^0-9]/g, ""))}
          keyboardType="number-pad"
          maxLength={3}
        />
      </Field>
      <Field label="性别">
        <View style={styles.modeRow}>
          {state.genderOptions.map((item) => (
            <Pressable key={item.id} onPress={() => state.setProfileField("gender", item.id)}>
              <Text style={state.profile.gender === item.id ? styles.tabActive : styles.muted}>
                {item.label}
              </Text>
            </Pressable>
          ))}
        </View>
      </Field>
      <Field label="身高（厘米）">
        <TextInput
          style={styles.input}
          value={state.profile.heightCm}
          onChangeText={(v) => state.setProfileField("heightCm", v.replace(/[^0-9]/g, ""))}
          keyboardType="number-pad"
          maxLength={3}
        />
      </Field>
      <Field label="性格">
        <TextInput
          style={styles.input}
          value={state.profile.personality}
          onChangeText={(v) => state.setProfileField("personality", v)}
          maxLength={200}
        />
      </Field>
      {state.showRoomNumber ? (
        <Field label="房间号">
          <TextInput
            style={styles.input}
            value={state.profile.roomNumber}
            onChangeText={(v) => state.setProfileField("roomNumber", v)}
            maxLength={32}
            autoCapitalize="none"
          />
        </Field>
      ) : null}
      <AiAvatarField avatar={state.avatar} />
      <AiVoicePicker
        picker={state.voicePicker}
        value={state.voiceSpeaker}
        onChange={state.setVoiceSpeaker}
      />
      {state.error ? <Text style={styles.error}>{state.error}</Text> : null}
      <View style={styles.actionStrip}>
        <Pressable style={styles.button} disabled={state.busy} onPress={() => void state.save()}>
          <Text style={styles.buttonText}>保存</Text>
        </Pressable>
        <Pressable style={styles.actionChip} disabled={state.busy} onPress={state.cancel}>
          <Text style={styles.actionChipText}>取消</Text>
        </Pressable>
      </View>
    </View>
  );
}
