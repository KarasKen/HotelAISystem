import { useState } from "react";

export function TaskBoard(props: {
  role: "hotel_owner" | "branch_admin";
  stale?: boolean;
  onAction: (taskId: string, action: string, reason: string) => void;
}) {
  const [filter, setFilter] = useState({ department: "", status: "", priority: "", overtime: false });
  return (
    <section>
      <h2>任务看板（{props.role === "hotel_owner" ? "全部分店" : "分店+创建者"}）</h2>
      {props.stale && <p>实时断线：显示陈旧状态，正在重新拉取快照…</p>}
      <div>
        <input placeholder="部门" value={filter.department} onChange={(e) => setFilter({ ...filter, department: e.target.value })} />
        <input placeholder="状态" value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })} />
        <input placeholder="优先级" value={filter.priority} onChange={(e) => setFilter({ ...filter, priority: e.target.value })} />
        <label>
          <input type="checkbox" checked={filter.overtime} onChange={(e) => setFilter({ ...filter, overtime: e.target.checked })} />
          仅超时
        </label>
      </div>
      <article>
        <h3>TASK-1001</h3>
        <p>配置快照与事件链</p>
        <button
          type="button"
          onClick={() => {
            const reason = window.prompt("请填写人工干预原因") ?? "";
            if (reason) props.onAction("TASK-1001", "manual_close", reason);
          }}
        >
          人工处理 / 异常关闭
        </button>
      </article>
    </section>
  );
}
