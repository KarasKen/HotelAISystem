import { Pressable, Text, View } from "react-native";
import { personalSettingsSummary, type Session } from "@hotel/client-core";
import { AvatarPanel } from "./AvatarPanel";
import { ChangePasswordPanel } from "./ChangePasswordPanel";
import { miscStyles as s } from "./miscStyles";

export function PersonalSettingsPanel(props: { session: Session; onBack?: () => void }) {
  const summary = personalSettingsSummary(props.session);
  return (
    <View>
      <View style={s.card}>
        {props.onBack ? (
          <Pressable onPress={props.onBack}>
            <Text style={s.link}>← 返回设置</Text>
          </Pressable>
        ) : null}
        <Text style={s.cardTitle}>{summary.title}</Text>
        <Text style={s.muted}>{summary.subtitle}</Text>
      </View>
      <AvatarPanel session={props.session} />
      <ChangePasswordPanel session={props.session} />
    </View>
  );
}
