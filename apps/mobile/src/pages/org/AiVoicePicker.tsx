import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { AiVoicePickerState } from "@hotel/client-core";
import { Field } from "./Field";
import { orgStyles as styles } from "./orgStyles";

const GENDER_TEXT = { female: "女声", male: "男声", other: "其他" } as const;

/** 对客音色选择：搜索 + 性别 / 场景筛选 + 可滚动列表 + 多语言试听（列表来自后端目录，失效音色自动消失） */
export function AiVoicePicker(props: {
  picker: AiVoicePickerState;
  value: string;
  onChange: (id: string) => void;
}) {
  const { picker, value, onChange } = props;
  return (
    <Field label={`对客音色（当前：${picker.labelOf(value)}）`}>
      <TextInput
        style={styles.input}
        placeholder="搜索音色名称 / 场景"
        value={picker.filter.query}
        onChangeText={picker.setQuery}
        autoCapitalize="none"
      />
      <View style={styles.chipRow}>
        {picker.genderOptions.map((item) => {
          const active = picker.filter.gender === item.id;
          return (
            <Pressable
              key={item.id}
              style={[styles.filterChip, active ? styles.filterChipActive : null]}
              onPress={() => picker.setGender(item.id)}
            >
              <Text style={active ? styles.filterChipTextActive : styles.filterChipText}>
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={styles.chipRow}>
        {["all", ...picker.scenes].map((scene) => {
          const active = picker.filter.scene === scene;
          return (
            <Pressable
              key={scene}
              style={[styles.filterChip, active ? styles.filterChipActive : null]}
              onPress={() => picker.setScene(scene)}
            >
              <Text style={active ? styles.filterChipTextActive : styles.filterChipText}>
                {scene === "all" ? "全部场景" : scene}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {picker.languages.length > 0 ? (
        <>
          <Text style={styles.muted}>试听语言</Text>
          <View style={styles.chipRow}>
            {picker.languages.map((lang) => {
              const active = picker.previewLanguage === lang.code;
              return (
                <Pressable
                  key={lang.code}
                  style={[styles.filterChip, active ? styles.filterChipActive : null]}
                  onPress={() => picker.setPreviewLanguage(lang.code)}
                >
                  <Text style={active ? styles.filterChipTextActive : styles.filterChipText}>
                    {lang.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </>
      ) : null}
      <Text style={styles.muted}>{picker.countText}</Text>
      {picker.previewNotice ? <Text style={styles.voiceNotice}>{picker.previewNotice}</Text> : null}
      <ScrollView style={styles.voiceList} nestedScrollEnabled>
        {picker.voices.map((voice) => (
          <View
            key={voice.id}
            style={[styles.voiceItem, voice.id === value ? styles.voiceItemSelected : null]}
          >
            <Pressable style={{ flex: 1 }} onPress={() => onChange(voice.id)}>
              <Text style={styles.voiceName}>{voice.label}</Text>
              <Text style={styles.muted}>
                {GENDER_TEXT[voice.gender]} · {voice.scene}
              </Text>
            </Pressable>
            <Pressable
              style={styles.filterChip}
              disabled={picker.previewingId === voice.id}
              onPress={() => void picker.preview(voice.id)}
            >
              <Text style={styles.filterChipText}>
                {picker.previewingId === voice.id ? "试听中…" : "▶ 试听"}
              </Text>
            </Pressable>
          </View>
        ))}
        {picker.loaded && picker.voices.length === 0 ? (
          <Text style={[styles.muted, { padding: 10 }]}>没有符合条件的音色</Text>
        ) : null}
      </ScrollView>
    </Field>
  );
}
