import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { orgStyles as styles } from "./orgStyles";

/** 带常驻标签的表单项：填了内容也始终看得见这一项是什么 */
export function Field(props: { label: string; children: ReactNode }) {
  return (
    <View style={styles.fieldBlock}>
      <Text style={styles.fieldLabel}>{props.label}</Text>
      {props.children}
    </View>
  );
}
