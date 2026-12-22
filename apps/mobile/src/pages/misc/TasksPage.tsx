import { Pressable, Text, View } from "react-native";
import { t, useTasksPage, type Session } from "@hotel/client-core";
import { miscStyles as s } from "./miscStyles";

export function TasksPage(props: { session: Session }) {
  const tasks = useTasksPage(props.session);
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{tasks.title}</Text>
      {tasks.loading ? <Text style={s.muted}>{t("加载中…")}</Text> : null}
      {tasks.error ? <Text style={s.error}>{tasks.error}</Text> : null}
      {tasks.items.map((task) => (
        <View key={task.id} style={s.listRow}>
          <Text>
            <Text style={s.rowTitle}>{task.title}</Text> · {task.statusText} · {task.priority}
          </Text>
          {task.actions.length > 0 ? (
            <View style={s.buttonRow}>
              {task.actions.map((item) => (
                <Pressable
                  key={item.action}
                  style={[s.buttonGhost, tasks.busyId === task.id ? s.buttonDisabled : null]}
                  disabled={tasks.busyId === task.id}
                  onPress={() => void tasks.act(task.id, item.action)}
                >
                  <Text style={s.buttonGhostText}>{item.label}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>
      ))}
      {tasks.emptyText ? <Text style={s.muted}>{tasks.emptyText}</Text> : null}
    </View>
  );
}
