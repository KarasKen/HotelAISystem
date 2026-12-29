import { Image, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";

/**
 * 统一头像：有图显示图，没图显示文字；`gray` 时两种都置灰（例如客房 AI 未开放住次）。
 * 所有头像位置都走这里，灰显只此一套规则（avatarGray）。
 * 不在线时在角上加小标记；在线保持原样。
 */
export function Avatar(props: {
  url?: string | null;
  text: string;
  /** 完整的容器样式（尺寸 / 圆角 / 配色由调用处决定） */
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  gray?: boolean;
  /** 对端不在线。在线不要传，界面与现在相同。 */
  offline?: boolean;
}) {
  const { url, text, style, textStyle, gray = false, offline = false } = props;
  return (
    <View style={[local.slot, style]}>
      <View style={[local.base, local.fill, url ? local.withImage : null, gray ? (url ? local.gray : local.grayText) : null]}>
        {url ? (
          <Image source={{ uri: url }} style={local.pic} resizeMode="cover" />
        ) : (
          <Text style={[local.text, textStyle]}>{text}</Text>
        )}
      </View>
      {offline ? <View style={local.offline} /> : null}
    </View>
  );
}

/** 统一灰显样式：头像之外的图（如对客 AI 立绘）也用它，灰显只此一套 */
export const avatarGrayStyle = { filter: "grayscale(1)" as const, opacity: 0.72 };

const local = StyleSheet.create({
  slot: { position: "relative", overflow: "visible" },
  base: { alignItems: "center", justifyContent: "center", overflow: "hidden" },
  fill: { width: "100%", height: "100%" },
  withImage: { backgroundColor: "#d6dde5" },
  pic: { width: "100%", height: "100%" },
  text: { color: "white", fontWeight: "700" },
  /** 统一灰显：图片和文字头像同样降饱和 + 降不透明度 */
  gray: avatarGrayStyle,
  grayText: { backgroundColor: "#b0b6bf", ...avatarGrayStyle },
  offline: {
    position: "absolute",
    right: -2,
    bottom: -2,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: "#9aa3ad",
    borderWidth: 2,
    borderColor: "#ffffff",
  },
});
