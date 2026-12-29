import { Text, View } from "react-native";
import { t, useRoomsPage, type Session } from "@hotel/client-core";
import { miscStyles as s } from "./miscStyles";

export function RoomsPage(props: { session: Session }) {
  const rooms = useRoomsPage(props.session);
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{rooms.title}</Text>
      {rooms.loading ? <Text style={s.muted}>{t("加载中…")}</Text> : null}
      {rooms.error ? <Text style={s.error}>{rooms.error}</Text> : null}
      {rooms.items.map((item) => (
        <View key={item.id} style={s.listRow}>
          <Text>{item.label}</Text>
        </View>
      ))}
      {rooms.emptyText ? <Text style={s.muted}>{rooms.emptyText}</Text> : null}
    </View>
  );
}
