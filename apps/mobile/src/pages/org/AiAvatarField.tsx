import { Image as ExpoImage } from "expo-image";
import { Image, Pressable, Text, TextInput, View } from "react-native";
import { t, type AiAvatarState } from "@hotel/client-core";
import { Field } from "./Field";
import { orgStyles as styles } from "./orgStyles";

const previewStyle = {
  width: 180,
  height: 240,
  borderRadius: 10,
  borderWidth: 1,
  borderColor: "#d5dbe3",
  backgroundColor: "#ededed",
} as const;

/**
 * AI 形象：写一段外观描述 → 点「生成形象」→ 预览。
 * 有立绘后可再生成 Idle / Speaking 循环动画，可预览、重做、删除。
 * 没填的人设项会自动补上，房间号不会。生图会产生费用，只有点按钮才会生成。
 */
export function AiAvatarField(props: { avatar: AiAvatarState }) {
  const { avatar } = props;
  const locked = avatar.busy || Boolean(avatar.animBusy);
  const generatingAnims = avatar.animBusy === "all" || avatar.animBusy === "idle" || avatar.animBusy === "speaking";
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
        <Pressable style={styles.button} disabled={locked} onPress={() => void avatar.generate()}>
          <Text style={styles.buttonText}>
            {avatar.busy ? t("生成中…（约 10~40 秒）") : avatar.hasAvatar ? t("重新生成形象") : t("生成形象")}
          </Text>
        </Pressable>
        {avatar.hasAvatar ? (
          <Pressable style={styles.actionChip} disabled={locked} onPress={avatar.clear}>
            <Text style={styles.actionChipText}>{t("移除形象")}</Text>
          </Pressable>
        ) : null}
      </View>
      {avatar.previewUrl ? (
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 14 }}>
          <Image source={{ uri: avatar.previewUrl }} style={previewStyle} resizeMode="contain" />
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
      {avatar.hasAvatar ? (
        <View style={{ gap: 8 }}>
          <View style={styles.actionStrip}>
            <Pressable style={styles.button} disabled={locked} onPress={() => void avatar.generateAnims()}>
              <Text style={styles.buttonText}>
                {generatingAnims
                  ? avatar.animProgress ||
                    (avatar.animBusy === "speaking"
                      ? t("正在生成说话动画…")
                      : t("正在生成待机动画…"))
                  : avatar.hasAnims
                    ? t("重新生成动画")
                    : t("生成动画")}
              </Text>
            </Pressable>
            {avatar.hasAnims ? (
              <Pressable style={styles.actionChip} disabled={locked} onPress={() => void avatar.clearAnims()}>
                <Text style={styles.actionChipText}>{t("删除动画")}</Text>
              </Pressable>
            ) : null}
          </View>
          {avatar.animBusy ? (
            <Text style={styles.muted}>
              {avatar.animProgress || t("动画要连续画好几帧，通常需要 1～3 分钟，请稍候，不要离开这一页。")}
            </Text>
          ) : null}
          {avatar.idleUrl || avatar.speakingUrl ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 14 }}>
              {avatar.idleUrl ? (
                <View style={{ gap: 6 }}>
                  <ExpoImage source={{ uri: avatar.idleUrl }} style={previewStyle} contentFit="contain" autoplay />
                  <Text style={styles.muted}>{t("待机动画 Idle（眨眼）")}</Text>
                  <View style={styles.actionStrip}>
                    <Pressable
                      style={styles.actionChip}
                      disabled={locked}
                      onPress={() => void avatar.refreshAnim("idle")}
                    >
                      <Text style={styles.actionChipText}>
                        {avatar.animBusy === "idle" ? t("正在生成待机动画…") : t("刷新动画")}
                      </Text>
                    </Pressable>
                    <Pressable
                      style={styles.actionChip}
                      disabled={locked}
                      onPress={() => void avatar.clearAnims("idle")}
                    >
                      <Text style={styles.actionChipText}>{t("删除动画")}</Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}
              {avatar.speakingUrl ? (
                <View style={{ gap: 6 }}>
                  <ExpoImage source={{ uri: avatar.speakingUrl }} style={previewStyle} contentFit="contain" autoplay />
                  <Text style={styles.muted}>{t("说话动画 Speaking（动嘴）")}</Text>
                  <View style={styles.actionStrip}>
                    <Pressable
                      style={styles.actionChip}
                      disabled={locked}
                      onPress={() => void avatar.refreshAnim("speaking")}
                    >
                      <Text style={styles.actionChipText}>
                        {avatar.animBusy === "speaking" ? t("正在生成说话动画…") : t("刷新动画")}
                      </Text>
                    </Pressable>
                    <Pressable
                      style={styles.actionChip}
                      disabled={locked}
                      onPress={() => void avatar.clearAnims("speaking")}
                    >
                      <Text style={styles.actionChipText}>{t("删除动画")}</Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}
            </View>
          ) : (
            <Text style={styles.muted}>
              {t("生成动画后，对客平时播放待机眨眼，说话时播放动嘴；没有动画就只显示立绘。")}
            </Text>
          )}
        </View>
      ) : null}
      {avatar.notice ? <Text style={styles.voiceNotice}>{avatar.notice}</Text> : null}
      {avatar.error ? <Text style={styles.error}>{avatar.error}</Text> : null}
    </Field>
  );
}
