import { Button, Text, View } from "react-native";

export function RemoteChatScreen(props: {
  bindingValid: boolean;
  onRebind: () => void;
  onUnbind: () => void;
  onSend: (text: string) => void;
}) {
  if (!props.bindingValid) {
    return (
      <View>
        <Text>绑定过期 / 退房 / 已撤销，已停止发送。</Text>
        <Button title="重新绑定" onPress={props.onRebind} />
      </View>
    );
  }
  return (
    <View>
      <Text>远程会话（仅当前住次与房间）</Text>
      <Button title="发送消息" onPress={() => props.onSend("hello")} />
      <Button title="主动解绑" onPress={props.onUnbind} />
    </View>
  );
}
