import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { t, useTokenLimitsPage, type Session, type TokenLimitCardState } from "@hotel/client-core";
import { miscStyles as s } from "./miscStyles";

export function TokenLimitsPage(props: { session: Session; activeRegion?: string | undefined }) {
  const limits = useTokenLimitsPage(props.session, props.activeRegion);
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{limits.title}</Text>
      <Text style={s.muted}>{limits.description}</Text>
      {limits.notes.map((note) => (
        <Text key={note} style={s.muted}>
          {note}
        </Text>
      ))}
      {limits.error ? <Text style={s.error}>{limits.error}</Text> : null}
      {limits.loading && limits.cards.length === 0 ? <Text style={s.muted}>{t("加载中…")}</Text> : null}
      <View style={limits.loading ? ts.dim : undefined}>
        {limits.cards.map((card) => (
          <LimitCard key={card.kind} card={card} />
        ))}
      </View>
    </View>
  );
}

function LimitCard({ card }: { card: TokenLimitCardState }) {
  return (
    <View style={ts.editor}>
      <Text style={s.sectionTitle}>{card.title}</Text>
      <Text>{card.ownerText}</Text>
      <Text>{card.vpText}</Text>
      <Text>{card.managerText}</Text>
      <Text style={s.rowTitle}>{card.effectiveText}</Text>
      <View style={s.buttonRow}>
        {card.options.map((item) => (
          <Pressable
            key={item.id}
            style={[ts.chip, item.active && ts.chipActive]}
            onPress={() => card.setUnlimited(item.id === "unlimited")}
          >
            <Text style={item.active ? ts.chipActiveText : ts.chipText}>{item.label}</Text>
          </Pressable>
        ))}
      </View>
      {!card.unlimited ? (
        <TextInput
          style={s.input}
          value={card.customValue}
          onChangeText={card.setCustomValue}
          keyboardType="number-pad"
          placeholder={t("每日 Token 上限")}
        />
      ) : null}
      {card.error ? <Text style={s.error}>{card.error}</Text> : null}
      {card.savedHint ? <Text style={s.muted}>{card.savedHint}</Text> : null}
      <Pressable style={[s.button, card.busy ? s.buttonDisabled : null]} disabled={card.busy} onPress={() => void card.save()}>
        <Text style={s.buttonText}>{card.busy ? t("保存中…") : t("保存")}</Text>
      </Pressable>
    </View>
  );
}

const ts = StyleSheet.create({
  chip: { borderWidth: 1, borderColor: "#d5dbe3", borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6 },
  chipActive: { backgroundColor: "#1f3b57", borderColor: "#1f3b57" },
  chipText: { color: "#1f3b57" },
  chipActiveText: { color: "white" },
  dim: { opacity: 0.55 },
  editor: { gap: 8, marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: "#eef2f6" },
});
