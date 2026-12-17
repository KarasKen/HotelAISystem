import { Pressable, Text, TextInput } from "react-native";
import { useOrgHotelSetup, type Session } from "@hotel/client-core";
import { orgStyles as styles } from "./orgStyles";

/** 老板「酒店账号设置」+ 生成酒店经理（无外层卡片，由调用方包） */
export function HotelSetup(props: { session: Session; onChanged?: () => void }) {
  const state = useOrgHotelSetup(props.session, { onChanged: props.onChanged });
  return (
    <>
      <Text style={styles.sectionTitle}>{state.title}</Text>
      <Text style={styles.muted}>{state.description}</Text>
      <TextInput
        style={styles.input}
        placeholder="老板姓名"
        value={state.ownerName}
        onChangeText={state.setOwnerName}
      />
      <TextInput
        style={styles.input}
        placeholder="酒店名称"
        value={state.hotelTitle}
        onChangeText={state.setHotelTitle}
      />
      <Text style={styles.muted}>酒店 ID（只能查看，不能修改）</Text>
      <Text style={styles.hotelId}>{state.hotelIdText}</Text>
      {state.hasHotelId ? (
        <Pressable onPress={() => void state.copyHotelId()}>
          <Text style={styles.link}>{state.copyLabel}</Text>
        </Pressable>
      ) : null}
      <Pressable style={styles.button} disabled={state.busy} onPress={() => void state.saveProfile()}>
        <Text style={styles.buttonText}>保存账号设置</Text>
      </Pressable>
      <Text style={styles.muted}>{state.managerIntro}</Text>
      <TextInput
        style={styles.input}
        placeholder="分店酒店名称"
        value={state.branchHotelName}
        onChangeText={state.setBranchHotelName}
      />
      <TextInput
        style={styles.input}
        placeholder="酒店经理姓名"
        value={state.managerName}
        onChangeText={state.setManagerName}
      />
      <TextInput
        style={styles.input}
        placeholder="登录账号"
        value={state.managerLogin}
        onChangeText={state.setManagerLogin}
        autoCapitalize="none"
      />
      <TextInput
        style={styles.input}
        placeholder="初始密码"
        value={state.managerPassword}
        onChangeText={state.setManagerPassword}
        secureTextEntry
      />
      <Pressable style={styles.button} disabled={state.busy} onPress={() => void state.createManager()}>
        <Text style={styles.buttonText}>生成酒店经理账号</Text>
      </Pressable>
      {state.message ? <Text>{state.message}</Text> : null}
      {state.error ? <Text style={styles.error}>{state.error}</Text> : null}
    </>
  );
}
