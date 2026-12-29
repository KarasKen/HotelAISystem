import { Button, Text, View } from "react-native";

export function TaskPanel(props: {
  filter: "pending" | "in_service" | "overtime" | "mine";
  onFilter: (f: "pending" | "in_service" | "overtime" | "mine") => void;
  onAction: (taskId: string, action: string, version: number) => void;
  empty?: boolean;
  offline?: boolean;
  conflict?: boolean;
}) {
  if (props.offline) return <Text>断网：动作不会伪造成功</Text>;
  if (props.empty) return <Text>空列表</Text>;
  if (props.conflict) return <Text>版本冲突：请刷新最新任务</Text>;
  return (
    <View>
      <View>
        <Button title="待接单" onPress={() => props.onFilter("pending")} />
        <Button title="服务中" onPress={() => props.onFilter("in_service")} />
        <Button title="超时" onPress={() => props.onFilter("overtime")} />
        <Button title="我负责" onPress={() => props.onFilter("mine")} />
      </View>
      <Text>当前筛选：{props.filter}</Text>
      <Button title="接单" onPress={() => props.onAction("t1", "accept", 1)} />
      <Button title="完成" onPress={() => props.onAction("t1", "complete", 2)} />
      <Button title="异常" onPress={() => props.onAction("t1", "exception", 2)} />
      <Button title="改派申请" onPress={() => props.onAction("t1", "reassign_request", 2)} />
    </View>
  );
}
