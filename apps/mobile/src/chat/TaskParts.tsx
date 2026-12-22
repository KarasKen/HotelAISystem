import { Pressable, Text, View } from "react-native";
import { t, type ChatRecycleChatView, type ChatTaskRowView } from "@hotel/client-core";
import { Avatar } from "../Avatar";
import { styles } from "./styles";

/** 一条任务：看板里带优先级与动作，归档视图里只读 */
export function TaskRow(props: {
  row: ChatTaskRowView;
  avatarUrl?: string | null;
  showPriority?: boolean;
  onAct?: (action: "accept" | "complete") => void;
}) {
  const { row } = props;
  const meta = [row.createdLabel, row.serviceName, props.showPriority ? row.priority : ""].filter(Boolean).join(" · ");
  return (
    <View style={styles.taskRow}>
      <View style={styles.taskIdentity}>
        <Avatar url={props.avatarUrl ?? null} text={row.aiAvatar} style={[styles.avatar, styles.ai, styles.taskAvatar]} />
        <Text style={styles.taskUsername} numberOfLines={1}>
          {row.aiName || "—"}
        </Text>
      </View>
      <View style={[styles.taskRoomBadge, row.roomMissing ? styles.taskRoomMissing : null]}>
        <Text style={[styles.taskRoomNumber, row.roomMissing ? styles.taskRoomMissingText : null]}>{row.roomBadge}</Text>
        <Text style={[styles.taskRoomLabel, row.roomMissing ? styles.taskRoomMissingText : null]}>{row.roomLabel}</Text>
      </View>
      <View style={styles.taskMain}>
        <View style={styles.taskTitle}>
          <Text style={styles.taskBranch}>{row.branchName || t("未分店")}</Text>
          <Text style={styles.taskStatus}>{row.statusName}</Text>
        </View>
        {meta ? (
          <Text style={styles.muted} numberOfLines={1}>
            {meta}
          </Text>
        ) : null}
        {row.summary ? <Text numberOfLines={1}>{row.summary}</Text> : null}
      </View>
      {row.canAct && props.onAct ? (
        <View style={styles.taskActions}>
          <Pressable onPress={() => props.onAct?.("accept")}>
            <Text style={styles.link}>{t("接单")}</Text>
          </Pressable>
          <Pressable onPress={() => props.onAct?.("complete")}>
            <Text style={styles.link}>{t("完成")}</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

/** 回收站里的聊天（只读） */
export function RecycleChatRow({ row }: { row: ChatRecycleChatView }) {
  const meta = [row.timeLabel, row.branchName].filter(Boolean).join(" · ");
  return (
    <View style={styles.task}>
      <View style={styles.taskTitle}>
        <Text style={styles.name}>{t("回收聊天")}</Text>
        {row.roomText ? <Text style={styles.taskRoom}>{row.roomText}</Text> : null}
      </View>
      {meta ? <Text style={styles.muted}>{meta}</Text> : null}
      <Text numberOfLines={2}>{row.previewText}</Text>
    </View>
  );
}
