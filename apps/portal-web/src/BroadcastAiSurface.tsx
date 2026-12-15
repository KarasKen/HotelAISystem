import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import type { Session } from "./session";
import { speakTextStream } from "./voice";

type TaskItem = {
  id: string;
  service_code: string;
  status: string;
  priority: string;
  room_id: string | null;
  branch_name?: string | null;
  source_ai_name?: string | null;
  room_number?: string | null;
  summary?: string | null;
  created_at?: string | null;
};

const SERVICE_LABEL: Record<string, string> = {
  delivery: "客房送物",
  cleaning: "客房清扫",
  dining: "餐饮",
  guest_service: "客房服务",
  repair: "维修报修",
  question: "酒店咨询",
};

const STATUS_LABEL: Record<string, string> = {
  pending_confirm: "待确认",
  pending_accept: "待接单",
  in_service: "服务中",
  manual_handle: "人工处理",
  pending_review: "待评价",
  completed: "已完成",
  closed: "已关闭",
};

function formatDateTime(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

/**
 * 播报 AI：任务列表与其它账号看板字段一致；详细播报只播一遍，串行不叠音。
 */
export function BroadcastAiSurface(props: { session: Session; onLogout: () => void }) {
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [lastAnnounced, setLastAnnounced] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const seenRef = useRef(new Set<string>());
  const bootstrapped = useRef(false);
  const tickLockRef = useRef(false);
  const voiceEnabledRef = useRef(true);
  const announceChainRef = useRef(Promise.resolve());

  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
  }, [voiceEnabled]);

  async function loadTasks() {
    const data = await api<{ items: TaskItem[] }>("/v1/tasks", {
      token: props.session.accessToken,
      query: {
        hotel_id: props.session.hotelId,
        branch_id: props.session.branchId,
      },
    });
    const items = data.items ?? [];
    setTasks(items);
    return items;
  }

  function buildAnnouncement(task: TaskItem): string {
    const service = SERVICE_LABEL[task.service_code] ?? task.service_code;
    const room = task.room_number ? `房间 ${task.room_number}` : task.room_id ? "客房" : "本店";
    const ai = task.source_ai_name ? `，来自 ${task.source_ai_name}` : "";
    const summary = task.summary?.trim();
    return summary
      ? `新任务提醒。${room}，${service}${ai}。${summary}。请相关同事尽快处理。`
      : `新任务提醒。${room}，${service}${ai}。请相关同事尽快处理。`;
  }

  function enqueueAnnounce(task: TaskItem) {
    const text = buildAnnouncement(task);
    const times = task.summary?.trim() ? 1 : 2;
    announceChainRef.current = announceChainRef.current
      .then(async () => {
        if (!voiceEnabledRef.current) return;
        setSpeaking(true);
        try {
          for (let i = 0; i < times; i += 1) {
            if (!voiceEnabledRef.current) break;
            await speakTextStream({ token: props.session.accessToken, text });
          }
          setLastAnnounced(text);
        } catch (err) {
          setError(err instanceof Error ? err.message : "播报失败");
        } finally {
          setSpeaking(false);
        }
      })
      .catch(() => undefined);
  }

  useEffect(() => {
    let cancelled = false;
    async function tick() {
      if (tickLockRef.current) return;
      tickLockRef.current = true;
      try {
        const items = await loadTasks();
        if (cancelled) return;
        if (!bootstrapped.current) {
          for (const item of items) seenRef.current.add(item.id);
          bootstrapped.current = true;
          return;
        }
        for (const item of items) {
          if (seenRef.current.has(item.id)) continue;
          seenRef.current.add(item.id);
          enqueueAnnounce(item);
        }
      } catch {
        // keep polling
      } finally {
        tickLockRef.current = false;
      }
    }
    void tick();
    const timer = window.setInterval(() => {
      void tick();
    }, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [props.session.accessToken, props.session.hotelId, props.session.branchId]);

  return (
    <div className="guest-ai-shell broadcast-ai" data-channel="web">
      <header className="guest-ai-top">
        <div>
          <strong>{props.session.displayName}</strong>
          <div className="muted">播报 AI · 任务列表</div>
        </div>
        <div className="guest-ai-actions">
          <label className="muted">
            <input
              type="checkbox"
              checked={voiceEnabled}
              onChange={(e) => setVoiceEnabled(e.target.checked)}
            />{" "}
            语音播报
          </label>
          <button type="button" onClick={props.onLogout}>
            退出
          </button>
        </div>
      </header>

      <div className="broadcast-banner" role="status">
        {speaking
          ? "正在播报新任务…"
          : "监听本店新任务；详细播报只播一遍，多单排队逐条播报。"}
        {lastAnnounced ? <div className="muted">最近播报：{lastAnnounced}</div> : null}
        {error ? <p className="error">{error}</p> : null}
      </div>

      <main className="broadcast-task-list wx-task-list">
        <h3>当前任务{tasks.length ? ` · ${tasks.length}` : ""}</h3>
        {tasks.length === 0 ? <p className="muted">当前没有可见任务。</p> : null}
        {tasks.map((task) => {
          const aiName = task.source_ai_name?.trim() || "";
          const room = task.room_number?.trim();
          return (
            <article key={task.id} className="wx-task-row">
              <span
                className="wx-task-identity"
                title={aiName || "未记录来源 AI"}
                aria-label={aiName ? `来源 ${aiName}` : "未记录来源 AI"}
              >
                <span className="wx-task-avatar">{(aiName || "AI").slice(0, 1)}</span>
                <em className="wx-task-username">{aiName || "—"}</em>
              </span>
              <span className={`wx-task-room-badge${room ? "" : " missing"}`}>
                <strong>{room || "—"}</strong>
                <em>{room ? "房间" : "未绑房"}</em>
              </span>
              <div className="wx-task-main">
                <div className="wx-task-title">
                  <strong>{SERVICE_LABEL[task.service_code] ?? task.service_code}</strong>
                  <span className="wx-task-status">{STATUS_LABEL[task.status] ?? task.status}</span>
                </div>
                <div className="wx-task-meta">
                  {task.created_at ? <span>{formatDateTime(task.created_at)}</span> : null}
                  {task.branch_name ? <span>{task.branch_name}</span> : null}
                  {task.priority ? <span>{task.priority}</span> : null}
                </div>
                {task.summary ? <p className="wx-task-summary">{task.summary}</p> : null}
              </div>
            </article>
          );
        })}
      </main>
    </div>
  );
}
