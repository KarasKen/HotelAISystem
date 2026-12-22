import { Text, View } from "react-native";
import { t, useOrgHotelAccounts, type Session } from "@hotel/client-core";
import { orgStyles as styles } from "./orgStyles";

/** 平台角色：全部酒店账号总览（只读卡片列表） */
export function HotelAccountsPanel(props: { session: Session }) {
  const state = useOrgHotelAccounts(props.session);
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{state.title}</Text>
      <Text style={styles.muted}>{state.description}</Text>
      {state.loading ? <Text style={styles.muted}>{t("加载中…")}</Text> : null}
      {state.error ? <Text style={styles.error}>{state.error}</Text> : null}
      {!state.loading && !state.error
        ? state.rows.map((row) => (
            <View key={row.id} style={styles.accountRow}>
              <Text style={styles.settingsItemTitle}>
                {row.name} · {row.roleText}
              </Text>
              <Text style={styles.muted}>
                {row.loginName} · {row.statusText}
              </Text>
              <Text style={styles.muted}>
                {row.hotelText} · {row.publicHotelId} · {row.branchText}
              </Text>
            </View>
          ))
        : null}
      {!state.loading && !state.error && state.rows.length === 0 ? (
        <Text style={styles.muted}>{state.emptyText}</Text>
      ) : null}
    </View>
  );
}
