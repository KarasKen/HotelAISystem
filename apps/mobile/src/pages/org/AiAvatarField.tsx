import { Image, Pressable, Text, TextInput, View } from "react-native";
import { t, type AiAvatarState } from "@hotel/client-core";
import { Field } from "./Field";
import { orgStyles as styles } from "./orgStyles";

/**
 * AI 形象：写一段外观描述 → 点「生成形象」→ 预览。
 * 没填的人设项会自动补上，房间号不会。生图会产生费用，只有点按钮才会生成。
 */
export function AiAvatarField(props: { avatar: AiAvatarState }) {
  const { avatar } = props;
  return (
    <Field label={t("AI 形象（二次元胸像立绘 + 头像，统一规格）")}>
      <TextInput
        style={[styles.input, { minHeight: 72, textAlignVertical: "top" }]}
        multiline
        maxLength={500}
        placeholder={t("描述外观，例如：黑色长发、戴细框眼镜、浅蓝色制服。可以留空，没填的人设项会自动补全")}
        value={avatar.description}
        onChangeText={avatar.setDescription}
      />
      <View style={styles.actionStrip}>
        <Pressable style={styles.button} disabled={avatar.busy} onPress={() => void avatar.generate()}>
          <Text style={styles.buttonText}>
            {avatar.busy ? t("生成中…（约 10~40 秒）") : avatar.hasAvatar ? t("重新生成形象") : t("生成形象")}
          </Text>
        </Pressable>
        {avatar.hasAvatar ? (
          <Pressable style={styles.actionChip} disabled={avatar.busy} onPress={avatar.clear}>
            <Text style={styles.actionChipText}>{t("移除形象")}</Text>
          </Pressable>
        ) : null}
      </View>
      {avatar.previewUrl ? (
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 14 }}>
          <Image
            source={{ uri: avatar.previewUrl }}
            style={{
              width: 180,
              height: 240,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: "#d5dbe3",
              backgroundColor: "#ededed",
            }}
            resizeMode="contain"
          />
          {avatar.iconUrl ? (
            <View style={{ alignItems: "center", gap: 4 }}>
              <Image
                source={{ uri: avatar.iconUrl }}
                style={{
                  width: 72,
                  height: 72,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: "#d5dbe3",
                  backgroundColor: "#c9d6e2",
                }}
                resizeMode="cover"
              />
              <Text style={styles.muted}>{t("头像（自动裁出）")}</Text>
            </View>
          ) : null}
        </View>
      ) : null}
      {avatar.notice ? <Text style={styles.voiceNotice}>{avatar.notice}</Text> : null}
      {avatar.error ? <Text style={styles.error}>{avatar.error}</Text> : null}
    </Field>
  );
}
