import { t, type ChatWorkspace } from "@hotel/client-core";
import { RecycleChatRow, TaskRow } from "./TaskParts";

export function TaskBoard({ ws }: { ws: ChatWorkspace }) {
  const { pager } = ws;
  return (
    <div className="wx-board">
      <h2>{t("任务看板")}</h2>
      <div className="wx-task-filters">
        {ws.taskFilters.map((item) => (
          <button
            key={item.value}
            type="button"
            className={ws.taskFilter === item.value ? "active" : ""}
            onClick={() => ws.selectTaskFilter(item.value)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {ws.taskFilterHint ? <p className="muted">{ws.taskFilterHint}</p> : null}
      {ws.taskFilter === "recycle" && ws.recycleChats.length > 0 ? (
        <div className="wx-task-list" style={{ marginBottom: 12 }}>
          {ws.recycleChats.map((row) => (
            <RecycleChatRow key={row.id} row={row} />
          ))}
        </div>
      ) : null}
      <div className="wx-task-list">
        {ws.pagedTasks.map((row) => (
          <TaskRow key={row.id} row={row} avatarUrl={ws.avatarUrlOf(row.aiAvatarId)} showPriority onAct={(action) => void ws.actOnTask(row.task, action)} />
        ))}
      </div>
      {ws.visibleTaskCount === 0 ? (
        <p className="muted">{ws.tasksLoading ? t("加载中…") : t("当前没有可见任务。")}</p>
      ) : null}
      {ws.visibleTaskCount > 0 ? (
        <div className="wx-task-pager">
          <button type="button" disabled={!pager.canPrev} onClick={pager.prev}>
            {t("上一页")}
          </button>
          <span>{pager.summaryText}</span>
          <button type="button" disabled={!pager.canNext} onClick={pager.next}>
            {t("下一页")}
          </button>
          <label className="wx-task-goto">
            {t("跳至")}
            <input
              type="number"
              min={1}
              max={pager.pageCount}
              value={pager.input}
              onChange={(event) => pager.setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") pager.goto();
              }}
            />
            <button type="button" onClick={() => pager.goto()}>
              {t("确定")}
            </button>
          </label>
        </div>
      ) : null}
    </div>
  );
}
