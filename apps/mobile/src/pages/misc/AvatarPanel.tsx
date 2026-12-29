import { useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { avatarText, errorMessage, pickImageAsDataUrl, t, useMyAvatar, type Session } from "@hotel/client-core";
import { Avatar } from "../../Avatar";
import { miscStyles as s } from "./miscStyles";

/** 网页走文件选择；手机原生走相册（先裁成方形，再压缩） */
async function pickAvatar(): Promise<string | null> {
  if (Platform.OS === "web") return pickImageAsDataUrl(512);
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw new Error(t("没有相册权限，请在系统设置里允许访问相册"));
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.4,
    base64: true,
  });
  if (res.canceled) return null;
  const asset = res.assets[0];
  if (!asset?.base64) throw new Error(t("读取图片失败，请换一张"));
  if (asset.base64.length > 1_900_000) throw new Error(t("图片太大了，请换一张小一点的"));
  return `data:${asset.mimeType ?? "image/jpeg"};base64,${asset.base64}`;
}

/** 个人设置：上传 / 更换 / 删除自己的头像（和微信一样）。系统管理员等平台账号不显示 */
export function AvatarPanel(props: { session: Session }) {
  const my = useMyAvatar(props.session);
  const [pickError, setPickError] = useState<string | null>(null);
  if (!my.supported) return null;

  async function choose() {
    setPickError(null);
    try {
      const dataUrl = await pickAvatar();
      if (dataUrl) await my.upload(dataUrl);
    } catch (err) {
      setPickError(errorMessage(err, t("选择图片失败")));
    }
  }

  const error = pickError ?? my.error;
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{t("我的头像")}</Text>
      <Text style={s.muted}>{t("同事在聊天和通讯录里会看到这张头像。没有头像时显示姓名首字。")}</Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <Avatar
          url={my.url}
          text={avatarText(props.session.displayName)}
          style={{ width: 72, height: 72, borderRadius: 12, backgroundColor: "#5c6b7a" }}
          textStyle={{ fontSize: 28 }}
        />
        <View style={{ gap: 8 }}>
          <Pressable style={[s.buttonGhost, my.busy ? s.buttonDisabled : null]} disabled={my.busy} onPress={() => void choose()}>
            <Text style={s.buttonGhostText}>{my.busy ? t("处理中…") : my.url ? t("更换头像") : t("上传头像")}</Text>
          </Pressable>
          {my.url ? (
            <Pressable style={[s.buttonGhost, my.busy ? s.buttonDisabled : null]} disabled={my.busy} onPress={() => void my.clear()}>
              <Text style={s.buttonGhostText}>{t("删除头像")}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
      {error ? <Text style={s.error}>{error}</Text> : null}
    </View>
  );
}
