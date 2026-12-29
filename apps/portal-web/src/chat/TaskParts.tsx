import { t, type ChatRecycleChatView, type ChatTaskRowView } from "@hotel/client-core";
import { Avatar } from "../Avatar";

export function TaskIdentity({ row, avatarUrl }: { row: ChatTaskRowView; avatarUrl?: string | null }) {
  return (
    <>
      <span className="wx-task-identity" title={row.aiTitle} aria-label={row.aiName ? t("来源 {name}", { name: row.aiName }) : t("未记录来源 AI")}>
        <Avatar className="wx-task-avatar" url={avatarUrl ?? null} text={row.aiAvatar} />
        <em className="wx-task-username">{row.aiName || "—"}</em>
      </span>
      <span className={`wx-task-room-badge${row.roomMissing ? " missing" : ""}`} title={row.roomTitle}>
        <strong>{row.roomBadge}</strong>
        <em>{row.roomLabel}</em>
      </span>
    </>
  );
}

/** 一条任务：看板里带优先级与动作，归档视图里只读 */
export function TaskRow(props: {
  row: ChatTaskRowView;
  avatarUrl?: string | null;
  showPriority?: boolean;
  onAct?: (action: "accept" | "complete") => void;
}) {
  const { row } = props;
  return (
    <article className="wx-task-row">
      <TaskIdentity row={row} avatarUrl={props.avatarUrl ?? null} />
      <div className="wx-task-main">
        <div className="wx-task-title">
          <strong className="wx-task-branch">{row.branchName || t("未分店")}</strong>
          <span className="wx-task-status">{row.statusName}</span>
        </div>
        <div className="wx-task-meta">
          {row.createdLabel ? <span>{row.createdLabel}</span> : null}
          {row.serviceName ? <span>{row.serviceName}</span> : null}
          {props.showPriority ? <span>{row.priority}</span> : null}
        </div>
        {row.summary ? <p className="wx-task-summary">{row.summary}</p> : null}
      </div>
      {row.canAct && props.onAct ? (
        <div className="wx-task-actions">
          <button type="button" onClick={() => props.onAct?.("accept")}>
            {t("接单")}
          </button>
          <button type="button" onClick={() => props.onAct?.("complete")}>
            {t("完成")}
          </button>
        </div>
      ) : null}
    </article>
  );
}

/** 回收站里的聊天（只读） */
export function RecycleChatRow({ row }: { row: ChatRecycleChatView }) {
  return (
    <article className="wx-task-row">
      <div className="wx-task-main">
        <div className="wx-task-title">
          <strong>{t("回收聊天")}</strong>
          {row.roomText ? <span className="wx-task-room">{row.roomText}</span> : null}
        </div>
        <div className="wx-task-meta">
          {row.timeLabel ? <span>{row.timeLabel}</span> : null}
          {row.branchName ? <span>{row.branchName}</span> : null}
        </div>
        <p className="wx-task-summary">{row.previewText}</p>
      </div>
    </article>
  );
}