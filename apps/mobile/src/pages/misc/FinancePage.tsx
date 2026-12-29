import { Text, View } from "react-native";
import { t, useFinancePage, type Session } from "@hotel/client-core";
import { miscStyles as s } from "./miscStyles";

export function FinancePage(props: { session: Session }) {
  const finance = useFinancePage(props.session);
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{finance.title}</Text>
      {finance.loading ? <Text style={s.muted}>{t("加载中…")}</Text> : null}
      {finance.error ? <Text style={s.error}>{finance.error}</Text> : null}
      {finance.summary ? (
        <>
          <Text>{t("积分：{points}", { points: finance.summary.pointsText })}</Text>
          <Text>{t("余额（分）：{cents}", { cents: finance.summary.moneyCentsText })}</Text>
        </>
      ) : null}
    </View>
  );
}
