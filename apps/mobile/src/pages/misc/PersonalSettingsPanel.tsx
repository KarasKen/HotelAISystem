import { Pressable, Text, View } from "react-native";
import { personalSettingsSummary, t, type Session } from "@hotel/client-core";
import { LanguagePanel } from "../../LanguagePicker";
import { AvatarPanel } from "./AvatarPanel";
import { ChangePasswordPanel } from "./ChangePasswordPanel";
import { ContactBindPanel } from "./ContactBindPanel";
import { miscStyles as s } from "./miscStyles";

export function PersonalSettingsPanel(props: { session: Session; onBack?: () => void }) {
  const summary = personalSettingsSummary(props.session);
  return (
    <View>
      <View style={s.card}>
        {props.onBack ? (
          <Pressable onPress={props.onBack}>
            <Text style={s.link}>{t("← 返回设置")}</Text>
          </Pressable>
        ) : null}
        <Text style={s.cardTitle}>{summary.title}</Text>
        <Text style={s.muted}>{summary.subtitle}</Text>
      </View>
      <LanguagePanel />
      <AvatarPanel session={props.session} />
      <ContactBindPanel session={props.session} />
      <ChangePasswordPanel session={props.session} />
    </View>
  );
}
