import { Pressable, Text, TextInput, View } from "react-native";
import { t, tk, type AiVoicePickerState } from "@hotel/client-core";
import { Field } from "./Field";
import { orgStyles as styles } from "./orgStyles";

const GENDER_TEXT = { female: tk("女声"), male: tk("男声"), other: tk("其他") } as const;

/**
 * 对客音色：外面常驻显示「当前音色」（名称 / 性别 / 场景 + 试听），点「更换音色」才展开选择面板。
 * 面板里：搜索 + 性别 / 场景筛选 + 分页列表 + 多语言试听；选定后自动收起，外面立刻显示新选的音色。
 */
export function AiVoicePicker(props: {
  picker: AiVoicePickerState;
  value: string;
  onChange: (id: string) => void;
}) {
  const { picker, value, onChange } = props;
  const current = picker.selectedVoice;
  return (
    <Field label={t("对客音色")}>
      <View style={styles.voiceCurrent}>
        <View style={{ flex: 1 }}>
          <Text style={styles.voiceName}>{picker.labelOf(value)}</Text>
          {current ? (
            <Text style={styles.muted}>
              {t(GENDER_TEXT[current.gender])} · {current.scene}
            </Text>
          ) : null}
        </View>
        <Pressable
          style={styles.filterChip}
          disabled={!value || picker.previewingId === value}
          onPress={() => void picker.preview(value)}
        >
          <Text style={styles.filterChipText}>{picker.previewingId === value ? t("试听中…") : t("▶ 试听")}</Text>
        </Pressable>
        <Pressable style={styles.actionChip} onPress={() => picker.setOpen(!picker.open)}>
          <Text style={styles.actionChipText}>{picker.open ? t("收起") : t("更换音色")}</Text>
        </Pressable>
      </View>
      {picker.previewNotice && !picker.open ? (
        <Text style={styles.voiceNotice}>{picker.previewNotice}</Text>
      ) : null}

      {picker.open ? (
        <View style={{ gap: 8 }}>
          <TextInput
            style={styles.input}
            placeholder={t("搜索音色名称 / 场景")}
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
                    {scene === "all" ? t("全部场景") : scene}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {picker.languages.length > 0 ? (
            <>
              <Text style={styles.muted}>{t("试听语言")}</Text>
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
          <View style={styles.voicePage}>
            {picker.pageVoices.map((voice) => (
              <View
                key={voice.id}
                style={[styles.voiceItem, voice.id === value ? styles.voiceItemSelected : null]}
              >
                <Pressable
                  style={{ flex: 1 }}
                  onPress={() => {
                    onChange(voice.id);
                    picker.setOpen(false);
                  }}
                >
                  <Text style={styles.voiceName}>
                    {voice.label}
                    {voice.id === value ? t("（当前）") : ""}
                  </Text>
                  <Text style={styles.muted}>
                    {t(GENDER_TEXT[voice.gender])} · {voice.scene}
                  </Text>
                </Pressable>
                <Pressable
                  style={styles.filterChip}
                  disabled={picker.previewingId === voice.id}
                  onPress={() => void picker.preview(voice.id)}
                >
                  <Text style={styles.filterChipText}>
                    {picker.previewingId === voice.id ? t("试听中…") : t("▶ 试听")}
                  </Text>
                </Pressable>
              </View>
            ))}
            {picker.loaded && picker.voices.length === 0 ? (
              <Text style={[styles.muted, { padding: 10 }]}>{t("没有符合条件的音色")}</Text>
            ) : null}
          </View>
          {picker.pageCount > 1 ? (
            <View style={styles.voicePager}>
              <Pressable
                style={[styles.actionChip, !picker.hasPrevPage ? { opacity: 0.4 } : null]}
                disabled={!picker.hasPrevPage}
                onPress={() => picker.goPage(picker.page - 1)}
              >
                <Text style={styles.actionChipText}>{t("上一页")}</Text>
              </Pressable>
              <Text style={styles.muted}>{picker.pageText}</Text>
              <Pressable
                style={[styles.actionChip, !picker.hasNextPage ? { opacity: 0.4 } : null]}
                disabled={!picker.hasNextPage}
                onPress={() => picker.goPage(picker.page + 1)}
              >
                <Text style={styles.actionChipText}>{t("下一页")}</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ) : null}
    </Field>
  );
}
