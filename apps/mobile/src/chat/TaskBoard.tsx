import { Pressable, Text, TextInput, View } from "react-native";
import { t, type ChatWorkspace } from "@hotel/client-core";
import { RecycleChatRow, TaskRow } from "./TaskParts";
import { styles } from "./styles";

export function TaskBoard({ ws }: { ws: ChatWorkspace }) {
  const { pager } = ws;
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{t("任务看板")}</Text>
      <View style={styles.modes}>
        {ws.taskFilters.map((item) => {
          const on = ws.taskFilter === item.value;
          return (
            <Pressable
              key={item.value}
              style={[styles.filterChip, on ? styles.filterChipActive : null]}
              onPress={() => ws.selectTaskFilter(item.value)}
            >
              <Text style={on ? styles.filterChipTextActive : styles.filterChipText}>{item.label}</Text>
            </Pressable>
          );
        })}
      </View>
      {ws.taskFilterHint ? <Text style={styles.muted}>{ws.taskFilterHint}</Text> : null}
      {ws.taskFilter === "recycle" ? ws.recycleChats.map((row) => <RecycleChatRow key={row.id} row={row} />) : null}
      {ws.pagedTasks.map((row) => (
        <TaskRow key={row.id} row={row} avatarUrl={ws.avatarUrlOf(row.aiAvatarId)} showPriority onAct={(action) => void ws.actOnTask(row.task, action)} />
      ))}
      {ws.visibleTaskCount === 0 ? (
        <Text style={styles.muted}>{ws.tasksLoading ? t("加载中…") : t("当前没有可见任务。")}</Text>
      ) : null}
      {ws.visibleTaskCount > 0 ? (
        <View style={styles.pager}>
          <Pressable disabled={!pager.canPrev} onPress={pager.prev}>
            <Text style={pager.canPrev ? styles.link : styles.muted}>{t("上一页")}</Text>
          </Pressable>
          <Text style={styles.muted}>{pager.summaryText}</Text>
          <Pressable disabled={!pager.canNext} onPress={pager.next}>
            <Text style={pager.canNext ? styles.link : styles.muted}>{t("下一页")}</Text>
          </Pressable>
          <TextInput
            style={styles.pageInput}
            value={pager.input}
            onChangeText={pager.setInput}
            keyboardType="number-pad"
            placeholder={t("页码")}
          />
          <Pressable onPress={() => pager.goto()}>
            <Text style={styles.link}>{t("跳转")}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}
