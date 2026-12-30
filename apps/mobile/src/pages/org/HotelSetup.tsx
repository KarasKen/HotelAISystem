import { Pressable, Text, TextInput } from "react-native";
import { t, useOrgHotelSetup, type Session } from "@hotel/client-core";
import { Field } from "./Field";
import { PasswordPair } from "./PasswordPair";
import { orgStyles as styles } from "./orgStyles";

/** 老板/副总「酒店账号设置」：老板可建副总并划定分店；双方可建经理 */
export function HotelSetup(props: { session: Session; onChanged?: () => void }) {
  const state = useOrgHotelSetup(props.session, { onChanged: props.onChanged });
  return (
    <>
      <Text style={styles.sectionTitle}>{state.title}</Text>
      <Text style={styles.muted}>{state.description}</Text>

      {state.isOwner ? (
        <>
          <Field label={t("老板姓名")}>
            <TextInput style={styles.input} value={state.ownerName} onChangeText={state.setOwnerName} />
          </Field>
          <Field label={t("酒店名称")}>
            <TextInput style={styles.input} value={state.hotelTitle} onChangeText={state.setHotelTitle} />
          </Field>
          <Text style={styles.muted}>{t("酒店 ID（只能查看，不能修改）")}</Text>
          <Text style={styles.hotelId}>{state.hotelIdText}</Text>
          {state.hasHotelId ? (
            <Pressable onPress={() => void state.copyHotelId()}>
              <Text style={styles.link}>{state.copyLabel}</Text>
            </Pressable>
          ) : null}
          <Pressable style={styles.button} disabled={state.busy} onPress={() => void state.saveProfile()}>
            <Text style={styles.buttonText}>{t("保存账号设置")}</Text>
          </Pressable>

          <Text style={styles.muted}>{state.vpIntro}</Text>
          <Field label={t("副总姓名")}>
            <TextInput style={styles.input} value={state.vpName} onChangeText={state.setVpName} />
          </Field>
          <Field label={t("登录账号")}>
            <TextInput
              style={styles.input}
              value={state.vpLogin}
              onChangeText={state.setVpLogin}
              autoCapitalize="none"
            />
          </Field>
          <PasswordPair fields={state.vpPasswordFields} />
          <Pressable style={styles.button} disabled={state.busy} onPress={() => void state.createVp()}>
            <Text style={styles.buttonText}>{t("生成副总账号")}</Text>
          </Pressable>
        </>
      ) : null}

      <Text style={styles.muted}>{state.managerIntro}</Text>
      <Field label={t("分店酒店名称")}>
        <TextInput
          style={styles.input}
          value={state.branchHotelName}
          onChangeText={state.setBranchHotelName}
        />
      </Field>
      <Field label={t("分店时区")}>
        {state.branchTimezoneOptions.map((item) => (
          <Pressable key={item.id} onPress={() => state.setBranchTimezoneSelect(item.id)}>
            <Text style={state.branchTimezoneSelect === item.id ? styles.buttonText : styles.muted}>
              {state.branchTimezoneSelect === item.id ? "● " : "○ "}
              {item.label}
            </Text>
          </Pressable>
        ))}
      </Field>
      {state.showCustomBranchTimezone ? (
        <Field label={t("IANA 时区")}>
          <TextInput
            style={styles.input}
            value={state.branchTimezoneCustom}
            onChangeText={state.setBranchTimezoneCustom}
            autoCapitalize="none"
            placeholder="Asia/Tokyo"
          />
        </Field>
      ) : null}
      <Field label={t("酒店经理姓名")}>
        <TextInput style={styles.input} value={state.managerName} onChangeText={state.setManagerName} />
      </Field>
      <Field label={t("登录账号")}>
        <TextInput
          style={styles.input}
          value={state.managerLogin}
          onChangeText={state.setManagerLogin}
          autoCapitalize="none"
        />
      </Field>
      <PasswordPair fields={state.passwordFields} />
      <Pressable style={styles.button} disabled={state.busy} onPress={() => void state.createManager()}>
        <Text style={styles.buttonText}>{t("生成酒店经理账号")}</Text>
      </Pressable>

      {state.message ? <Text>{state.message}</Text> : null}
      {state.error ? <Text style={styles.error}>{state.error}</Text> : null}
    </>
  );
}
