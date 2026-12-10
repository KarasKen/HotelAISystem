import { useState } from "react";
import { Button, Text, TextInput, View } from "react-native";

const TOKEN_KEY = "guest_restricted_token";

export function BindingScreen(props: {
  onBound: (token: string) => void;
  storeToken: (token: string | null) => Promise<void>;
  consume: (code: string, label?: string) => Promise<{ restricted_token: string }>;
}) {
  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);

  return (
    <View>
      <Text>扫码 / 一次性码绑定</Text>
      <TextInput value={code} onChangeText={setCode} placeholder="一次性码" />
      <TextInput value={label} onChangeText={setLabel} placeholder="称呼（可选）" />
      <Button
        title="绑定"
        onPress={async () => {
          try {
            const res = await props.consume(code, label || undefined);
            await props.storeToken(res.restricted_token);
            props.onBound(res.restricted_token);
          } catch {
            setError("绑定失败或码已失效");
          }
        }}
      />
      {error ? <Text>{error}</Text> : null}
      <Text>绑定为短期授权，非永久好友关系。</Text>
      <Text accessibilityLabel={TOKEN_KEY}>本地仅保存受限 token</Text>
    </View>
  );
}
