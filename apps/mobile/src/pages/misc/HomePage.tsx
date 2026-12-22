import { Text, View } from "react-native";
import { t, useHomePage, type Session } from "@hotel/client-core";
import { miscStyles as s } from "./miscStyles";

export function HomePage(props: { session: Session }) {
  const home = useHomePage(props.session);
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{home.greeting}</Text>
      <Text style={s.muted}>{home.identityText}</Text>
      {home.hotelPublicId ? (
        <>
          <Text style={s.muted}>
            {t("酒店 ID")} {home.hotelIdHint}
          </Text>
          <Text style={s.hotelId}>{home.hotelPublicId}</Text>
        </>
      ) : null}
    </View>
  );
}
