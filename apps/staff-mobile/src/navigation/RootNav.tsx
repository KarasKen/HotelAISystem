import type { ReactNode } from "react";
import { Button, Text, View } from "react-native";

export type StaffPage = "tasks" | "chat";

/** Staff app only exposes task panel + chat — no account/config/points routes. */
export function RootNav(props: {
  page: StaffPage;
  onChange: (page: StaffPage) => void;
  tasks: ReactNode;
  chat: ReactNode;
}) {
  return (
    <View>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button title="任务" onPress={() => props.onChange("tasks")} />
        <Button title="聊天" onPress={() => props.onChange("chat")} />
      </View>
      <Text>{props.page === "tasks" ? "任务面板" : "聊天"}</Text>
      {props.page === "tasks" ? props.tasks : props.chat}
    </View>
  );
}
