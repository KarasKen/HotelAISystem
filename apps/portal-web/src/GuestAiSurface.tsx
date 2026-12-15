import { useEffect, useMemo, useRef, useState } from "react";
import { api, apiTurnStream } from "./api";
import type { Session } from "./session";

type ChatTurn = { id: string; role: "guest" | "ai"; body: string };

type TaskItem = {
  id: string;
  service_code: string;
  status: string;
  room_id: string | null;
};

type NoticeItem = {
  id: string;
  kind: "service" | "hotel";
  text: string;
};

const SERVICE_LABEL: Record<string, string> = {
  delivery: "客房送物",
  cleaning: "客房清扫",
  dining: "餐饮送餐",
  repair: "维修报修",
  question: "酒店咨询",
  guest_service: "客房服务",
};

const ACTIVE_STATUS = new Set([
  "pending_confirm",
  "pending_accept",
  "in_service",
  "manual_handle",
  "pending_review",
]);

const STATUS_HINT: Record<string, string> = {
  pending_confirm: "待确认",
  pending_accept: "已派遣·待接单",
  in_service: "服务中",
  manual_handle: "人工处理中",
  pending_review: "待您确认",
};

const HOTEL_NOTICES: NoticeItem[] = [
  { id: "hotel-quiet", kind: "hotel", text: "酒店通知：23:00–07:00 请保持安静" },
];

function avatarLetter(name: string): string {
  return name.trim().slice(0, 1) || "A";
}

export function GuestAiSurface(props: { session: Session; onLogout: () => void }) {
  const isGuest = props.session.role === "guest";
  const [text, setText] = useState("");
  const [turns, setTurns] = useState<ChatTurn[]>([
    {
      id: "welcome",
      role: "ai",
      body: isGuest
        ? "您好，我是房间 AI。外出时也可继续点餐、报修或咨询。"
        : "您好，我是本房 AI 服务员。直接告诉我需要什么即可。",
    },
  ]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [noticeIndex, setNoticeIndex] = useState(0);
  const staffCursorRef = useRef<string | null>(null);
  const seenStaffRef = useRef(new Set<string>());

  async function loadTasks() {
    const data = await api<{ items: TaskItem[] }>("/v1/tasks", {
      token: props.session.accessToken,
      query: {
        hotel_id: props.session.hotelId,
        branch_id: props.session.branchId,
        room_id: props.session.roomId ?? undefined,
      },
    });
    setTasks(data.items ?? []);
  }

  async function loadStaffReplies() {
    const data = await api<{
      items: Array<{ message_id: string; paraphrase: string }>;
      anchor_message_id?: string | null;
    }>("/v1/ai/staff-replies", {
      token: props.session.accessToken,
      query: { after_message_id: staffCursorRef.current ?? undefined },
    });
    if (!staffCursorRef.current && data.anchor_message_id) {
      staffCursorRef.current = data.anchor_message_id;
      return;
    }
    const items = (data.items ?? []).filter((item) => !seenStaffRef.current.has(item.message_id));
    if (!items.length) return;
    for (const item of items) seenStaffRef.current.add(item.message_id);
    staffCursorRef.current = items[items.length - 1]!.message_id;
    setTurns((rows) => [
      ...rows,
      ...items.map((item) => ({
        id: `staff-${item.message_id}`,
        role: "ai" as const,
        body: item.paraphrase,
      })),
    ]);
  }

  useEffect(() => {
    loadTasks().catch(() => undefined);
    loadStaffReplies().catch(() => undefined);
    const timer = window.setInterval(() => {
      loadTasks().catch(() => undefined);
      loadStaffReplies().catch(() => undefined);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [props.session.accessToken, props.session.hotelId, props.session.branchId, props.session.roomId]);

  const notices = useMemo(() => {
    const roomId = props.session.roomId;
    const serviceNotices: NoticeItem[] = tasks
      .filter((task) => ACTIVE_STATUS.has(task.status))
      .filter((task) => !roomId || !task.room_id || task.room_id === roomId)
      .map((task) => ({
        id: task.id,
        kind: "service" as const,
        text: `${SERVICE_LABEL[task.service_code] ?? task.service_code} · ${STATUS_HINT[task.status] ?? task.status}`,
      }));
    return [...serviceNotices, ...HOTEL_NOTICES];
  }, [tasks, props.session.roomId]);

  useEffect(() => {
    if (notices.length <= 1) {
      setNoticeIndex(0);
      return;
    }
    const timer = window.setInterval(() => {
      setNoticeIndex((current) => (current + 1) % notices.length);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [notices.length]);

  async function send() {
    const content = text.trim();
    if (!content || busy) return;
    setBusy(true);
    setError(null);
    const thinkingId = `t-${Date.now()}`;
    setTurns((rows) => [
      ...rows,
      { id: `g-${Date.now()}`, role: "guest", body: content },
      { id: thinkingId, role: "ai", body: "稍等，正在安排…" },
    ]);
    setText("");
    try {
      const res = await apiTurnStream({
        token: props.session.accessToken,
        body: {
          hotel_id: props.session.hotelId,
          branch_id: props.session.branchId,
          room_id: props.session.roomId,
          text: content,
        },
        onDelta: (replyText) => {
          setTurns((rows) =>
            rows.map((row) => (row.id === thinkingId ? { ...row, body: replyText } : row)),
          );
        },
      });
      const reply =
        res.intent?.reply_text ??
        res.knowledge?.reply_text ??
        res.safety?.reply_text ??
        res.reply_text ??
        "已收到，正在为您安排。";
      if (res.timing) {
        console.info(
          `[ai-turn] source=${res.timing.intent_source ?? "?"} first_reply_ms=${res.timing.first_reply_ms ?? "?"} intent_ms=${res.timing.intent_ms ?? "?"} total_ms=${res.timing.total_ms ?? "?"}`,
        );
      }
      setTurns((rows) =>
        rows.map((row) => (row.id === thinkingId ? { ...row, body: reply } : row)),
      );
      void loadTasks().catch(() => undefined);
    } catch (err) {
      setTurns((rows) => rows.filter((row) => row.id !== thinkingId));
      setError(err instanceof Error ? err.message : "发送失败");
    } finally {
      setBusy(false);
    }
  }

  const currentNotice = notices[noticeIndex] ?? notices[0];

  return (
    <div className="guest-ai-shell" data-channel="web">
      <header className="guest-ai-head">
        <div className="guest-ai-identity">
          <span className="guest-ai-avatar">{avatarLetter(props.session.displayName)}</span>
          <div>
            <strong>{props.session.displayName}</strong>
            <div className="muted">{isGuest ? "旅客远程 · 单页" : "客房 AI · 对客单页"}</div>
          </div>
        </div>
        <button type="button" className="linkish" onClick={props.onLogout}>
          退出
        </button>
      </header>

      <div className="guest-ai-stage">
        <div className="guest-ai-messages">
          {turns.map((turn) => (
            <div key={turn.id} className={`guest-ai-row ${turn.role === "guest" ? "mine" : ""}`}>
              {turn.role === "ai" ? <span className="guest-ai-avatar mini">{avatarLetter(props.session.displayName)}</span> : null}
              <div className={`guest-ai-bubble ${turn.role}`}>{turn.body}</div>
            </div>
          ))}
          {error ? <p className="error">{error}</p> : null}
        </div>
        <aside className="guest-ai-figure" aria-hidden="true">
          <div className="guest-ai-figure-card">
            <span>{avatarLetter(props.session.displayName)}</span>
            <em>AI 形象</em>
          </div>
        </aside>
      </div>

      {currentNotice ? (
        <div className={`guest-ai-ticker ${currentNotice.kind}`} role="status">
          <span className="guest-ai-ticker-label">{currentNotice.kind === "service" ? "本房服务" : "酒店公告"}</span>
          <span className="guest-ai-ticker-text">{currentNotice.text}</span>
          {notices.length > 1 ? (
            <span className="guest-ai-ticker-count">
              {noticeIndex + 1}/{notices.length}
            </span>
          ) : null}
        </div>
      ) : null}

      <form
        className="guest-ai-composer"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={2}
          placeholder="直接说需求，例如：送两瓶水"
        />
        <button type="submit" className="primary" disabled={busy || !text.trim()}>
          发送
        </button>
      </form>
    </div>
  );
}
