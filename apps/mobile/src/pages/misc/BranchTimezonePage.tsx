import { Pressable, Text, TextInput, View } from "react-native";
import { t, useBranchTimezonePage, type Session } from "@hotel/client-core";
import { miscStyles as s } from "./miscStyles";

export function BranchTimezonePage(props: { session: Session; activeRegion?: string | undefined }) {
  const tz = useBranchTimezonePage(props.session, props.activeRegion);
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{tz.title}</Text>
      <Text style={s.muted}>{tz.description}</Text>
      {tz.notes.map((note) => (
        <Text key={note} style={s.muted}>
          {note}
        </Text>
      ))}
      {tz.error ? <Text style={s.error}>{tz.error}</Text> : null}
      {tz.loading ? <Text style={s.muted}>{t("加载中…")}</Text> : null}
      <Text>{t("分店时区")}</Text>
      {tz.options.map((item) => (
        <Pressable
          key={item.id}
          disabled={!tz.canEdit || tz.loading}
          onPress={() => tz.setSelectValue(item.id)}
          style={s.settingsItem}
        >
          <Text style={tz.selectValue === item.id ? s.settingsItemTitle : s.muted}>
            {tz.selectValue === item.id ? "● " : "○ "}
            {item.label}
          </Text>
        </Pressable>
      ))}
      {tz.showCustom ? (
        <>
          <Text>{t("IANA 时区")}</Text>
          <TextInput
            style={s.input}
            value={tz.customTimezone}
            onChangeText={tz.setCustomTimezone}
            autoCapitalize="none"
            placeholder="Asia/Tokyo"
            editable={tz.canEdit && !tz.loading}
          />
        </>
      ) : null}
      {tz.savedHint ? <Text style={s.muted}>{tz.savedHint}</Text> : null}
      <Pressable
        style={[s.button, !tz.canEdit || tz.busy || tz.loading ? s.buttonDisabled : null]}
        disabled={!tz.canEdit || tz.busy || tz.loading}
        onPress={() => void tz.save()}
      >
        <Text style={s.buttonText}>{tz.busy ? t("保存中…") : t("保存")}</Text>
      </Pressable>
    </View>
  );
}
