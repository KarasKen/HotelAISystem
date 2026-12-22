import { Text, View } from "react-native";
import { t, useAuditPage, type Session } from "@hotel/client-core";
import { miscStyles as s } from "./miscStyles";

export function AuditPage(props: { session: Session }) {
  const audit = useAuditPage(props.session);
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{audit.title}</Text>
      {audit.loading ? <Text style={s.muted}>{t("加载中…")}</Text> : null}
      {audit.error ? <Text style={s.error}>{audit.error}</Text> : null}
      {audit.items.map((item) => (
        <View key={item.id} style={s.listRow}>
          <Text>{item.action}</Text>
          {item.timeText ? <Text style={s.muted}>{item.timeText}</Text> : null}
        </View>
      ))}
      {audit.emptyText ? <Text style={s.muted}>{audit.emptyText}</Text> : null}
    </View>
  );
}
