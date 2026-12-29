import { Pressable, Text, TextInput, View } from "react-native";
import { t, useGuestMicIdlePage, type Session } from "@hotel/client-core";
import { miscStyles as s } from "./miscStyles";

export function GuestMicIdlePage(props: { session: Session; activeRegion?: string | undefined }) {
  const idle = useGuestMicIdlePage(props.session, props.activeRegion);
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{idle.title}</Text>
      <Text style={s.muted}>{idle.description}</Text>
      {idle.notes.map((note) => (
        <Text key={note} style={s.muted}>
          {note}
        </Text>
      ))}
      {idle.error ? <Text style={s.error}>{idle.error}</Text> : null}
      {idle.loading ? <Text style={s.muted}>{t("加载中…")}</Text> : null}
      <Text>{t("自动关麦秒数")}</Text>
      <TextInput
        style={s.input}
        value={idle.seconds}
        onChangeText={idle.setSeconds}
        keyboardType="number-pad"
        editable={idle.canEdit && !idle.loading}
      />
      {idle.savedHint ? <Text style={s.muted}>{idle.savedHint}</Text> : null}
      <Pressable
        style={[s.button, !idle.canEdit || idle.busy || idle.loading ? s.buttonDisabled : null]}
        disabled={!idle.canEdit || idle.busy || idle.loading}
        onPress={() => void idle.save()}
      >
        <Text style={s.buttonText}>{idle.busy ? t("保存中…") : t("保存")}</Text>
      </Pressable>
    </View>
  );
}
