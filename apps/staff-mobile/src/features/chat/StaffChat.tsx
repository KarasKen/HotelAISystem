import { Button, Text, TextInput, View } from "react-native";
import { useState } from "react";

export function StaffChat(props: {
  conversations: Array<{ id: string; title: string; unread: number; canSend: boolean; isAi: boolean }>;
  onSend: (conversationId: string, text: string) => Promise<void>;
}) {
  const [active, setActive] = useState(props.conversations[0]?.id);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const current = props.conversations.find((c) => c.id === active);

  return (
    <View>
      <Text>本分店 AI 与相关人员</Text>
      {props.conversations.map((c) => (
        <Button key={c.id} title={`${c.title} · 未读 ${c.unread}`} onPress={() => setActive(c.id)} />
      ))}
      {current?.isAi ? (
        <View>
          <Text>AI 会话只读 — 输入区已禁用</Text>
        </View>
      ) : (
        <View>
          <TextInput value={text} onChangeText={setText} placeholder="发送工作消息" />
          <Button
            title="发送"
            onPress={async () => {
              if (!current) return;
              try {
                await props.onSend(current.id, text);
                setText("");
                setError(null);
              } catch {
                setError("无权限或发送失败（不会本地伪造成功）");
              }
            }}
          />
        </View>
      )}
      {error ? <Text>{error}</Text> : null}
    </View>
  );
}
