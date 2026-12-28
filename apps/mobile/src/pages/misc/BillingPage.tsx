import { Pressable, Switch, Text, TextInput, View } from "react-native";
import { t, useBillingPage, type Session } from "@hotel/client-core";
import { miscStyles as s } from "./miscStyles";

export function BillingPage(props: { session: Session }) {
  const billing = useBillingPage(props.session);
  const status = billing.status;
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{billing.title}</Text>
      <Text style={s.muted}>{t("没有免费试用。可选订阅制、按量收费，或综合（先用订阅流量，用完后可再选按量）。")}</Text>
      {billing.loading ? <Text style={s.muted}>{t("加载中…")}</Text> : null}
      {billing.error ? <Text style={s.error}>{billing.error}</Text> : null}
      {billing.notice ? <Text style={s.muted}>{billing.notice}</Text> : null}
      {status ? (
        <>
          <Text>
            {t("当前状态：{status}", { status: status.whitelisted ? t("测试白名单") : (status.status ?? t("未开通")) })}
          </Text>
          {status.reason ? <Text style={s.error}>{status.reason}</Text> : null}
          <Text>{t("钱包余额（分）：{cents}", { cents: status.wallet_cents })}</Text>
          <Text>
            {t("本月流量：已用 {used} / 含 {included}", {
              used: String(status.used_tokens),
              included: String(status.included_tokens),
            })}
          </Text>
          <View style={s.buttonRow}>
            {(["subscription", "payg", "hybrid"] as const).map((plan) => (
              <Pressable key={plan} style={s.buttonGhost} onPress={() => billing.setPlan(plan)}>
                <Text style={s.buttonGhostText}>
                  {plan === "subscription" ? t("订阅制") : plan === "payg" ? t("按量收费") : t("综合")}
                  {billing.plan === plan ? " ✓" : ""}
                </Text>
              </Pressable>
            ))}
          </View>
          {billing.plan === "hybrid" ? (
            <View style={s.buttonRow}>
              <Text>{t("订阅流量用完后改为按量收费")}</Text>
              <Switch value={billing.paygEnabled} onValueChange={billing.setPaygEnabled} />
            </View>
          ) : null}
          <Pressable style={s.button} disabled={billing.busy} onPress={() => void billing.savePlan()}>
            <Text style={s.buttonText}>{t("保存套餐")}</Text>
          </Pressable>
          <Pressable style={s.buttonGhost} disabled={billing.busy} onPress={() => void billing.bindMock()}>
            <Text style={s.buttonGhostText}>{t("绑定模拟支付")}</Text>
          </Pressable>
          <Pressable style={s.buttonGhost} disabled={billing.busy} onPress={() => void billing.bindMock(true)}>
            <Text style={s.buttonGhostText}>{t("绑定会失败的模拟卡")}</Text>
          </Pressable>
          <Pressable style={s.button} disabled={billing.busy} onPress={() => void billing.activate()}>
            <Text style={s.buttonText}>{t("开通服务")}</Text>
          </Pressable>
          <Text style={s.muted}>{t("充值金额（元）")}</Text>
          <TextInput style={s.input} value={billing.topupYuan} onChangeText={billing.setTopupYuan} keyboardType="decimal-pad" />
          <Pressable style={s.button} disabled={billing.busy} onPress={() => void billing.topup()}>
            <Text style={s.buttonText}>{t("充值")}</Text>
          </Pressable>
          <Text style={s.muted}>
            {status.has_payment_method ? t("已绑定支付方式") : t("尚未绑定支付方式")}
          </Text>
          <Text style={s.sectionTitle}>{t("电子收据")}</Text>
          {billing.receipts.length === 0 ? <Text style={s.muted}>{t("暂无收据")}</Text> : null}
          {billing.receipts.map((row) => (
            <Text key={row.id}>
              {row.receipt_no} · {row.title} · {row.amount_cents} {row.currency}
            </Text>
          ))}
        </>
      ) : null}
    </View>
  );
}
