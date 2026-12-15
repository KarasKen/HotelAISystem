import { useEffect, useState } from "react";
import { Button, StyleSheet, Text, TextInput, View } from "react-native";

type Notice = { id: string; kind: "service" | "hotel"; text: string };

const DEMO_NOTICES: Notice[] = [
  { id: "svc-1", kind: "service", text: "送餐 · 服务中" },
  { id: "hotel-1", kind: "hotel", text: "酒店通知：健身房今日 22:00 关闭" },
];

export function RemoteChatScreen(props: {
  bindingValid: boolean;
  onRebind: () => void;
  onUnbind: () => void;
  onSend: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const [noticeIndex, setNoticeIndex] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setNoticeIndex((current) => (current + 1) % DEMO_NOTICES.length);
    }, 4000);
    return () => clearInterval(timer);
  }, []);

  if (!props.bindingValid) {
    return (
      <View style={styles.box}>
        <Text>绑定过期 / 退房 / 已撤销，已停止发送。</Text>
        <Button title="重新绑定" onPress={props.onRebind} />
      </View>
    );
  }

  const notice = DEMO_NOTICES[noticeIndex] ?? DEMO_NOTICES[0];

  return (
    <View style={styles.shell}>
      <Text style={styles.title}>房间 AI · 远程单页</Text>
      <Text style={styles.muted}>主体是对话；底部临时公告看本房服务与酒店通知。</Text>
      <View style={styles.bubble}>
        <Text>您好，外出时也可以继续点餐、报修或咨询。</Text>
      </View>
      <View style={[styles.ticker, notice.kind === "service" ? styles.tickerService : styles.tickerHotel]}>
        <Text style={styles.tickerLabel}>{notice.kind === "service" ? "本房服务" : "酒店公告"}</Text>
        <Text style={styles.tickerText}>{notice.text}</Text>
      </View>
      <TextInput
        style={styles.input}
        value={text}
        onChangeText={setText}
        placeholder="直接说需求"
      />
      <Button
        title="发送"
        onPress={() => {
          props.onSend(text.trim() || "hello");
          setText("");
        }}
      />
      <Button title="主动解绑" onPress={props.onUnbind} />
    </View>
  );
}

const styles = StyleSheet.create({
  shell: { padding: 16, gap: 12 },
  box: { padding: 16, gap: 12 },
  title: { fontSize: 18, fontWeight: "700" },
  muted: { color: "#5c6b7a" },
  bubble: {
    backgroundColor: "white",
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: "#e6ebf0",
  },
  ticker: {
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 4,
  },
  tickerService: { backgroundColor: "#fff4d6" },
  tickerHotel: { backgroundColor: "#e8f1fb" },
  tickerLabel: { fontSize: 12, fontWeight: "700", color: "#1f3b57" },
  tickerText: { fontSize: 13 },
  input: {
    borderWidth: 1,
    borderColor: "#d5dbe3",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: "white",
  },
});
