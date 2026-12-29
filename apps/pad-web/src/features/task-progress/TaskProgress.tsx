import { useMemo } from "react";

export interface TaskTimelineItem {
  event_id: string;
  status: string;
  at: string;
  note?: string;
}

export function TaskProgress(props: {
  taskId: string;
  status: string;
  timeline: TaskTimelineItem[];
  stayActive: boolean;
  deviceOnline: boolean;
  onConfirmDone: () => void;
  onUnresolved: () => void;
  onHuman: () => void;
}) {
  const uniqueTimeline = useMemo(() => {
    const seen = new Set<string>();
    return props.timeline.filter((t) => {
      if (seen.has(t.event_id)) return false;
      seen.add(t.event_id);
      return true;
    });
  }, [props.timeline]);

  if (!props.stayActive) {
    return <p>住次/绑定已失效，远程操作已停止。可联系人工服务。</p>;
  }

  return (
    <section>
      <h2>任务 {props.taskId}</h2>
      <p>状态：{props.status}</p>
      {!props.deviceOnline && <p>设备离线提示：网络异常，人工联系方式仍可用。</p>}
      <ol>
        {uniqueTimeline.map((t) => (
          <li key={t.event_id}>
            {t.at} · {t.status} {t.note ?? ""}
          </li>
        ))}
      </ol>
      {props.status === "awaiting_guest_confirm" && (
        <div>
          <button type="button" onClick={props.onConfirmDone}>确认完成</button>
          <button type="button" onClick={props.onUnresolved}>未解决反馈</button>
        </div>
      )}
      {props.status === "closed" && (
        <div>
          <p>已关闭</p>
          <button type="button" onClick={props.onHuman}>人工入口</button>
        </div>
      )}
      <button type="button" onClick={props.onHuman}>联系人工</button>
    </section>
  );
}
