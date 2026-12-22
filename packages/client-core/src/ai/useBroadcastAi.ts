import { useEffect, useRef, useState } from "react";
import { errorMessage, useApi } from "../client";
import { t } from "../i18n";
import { formatDateTime, serviceLabel, statusLabel } from "../labels";
import type { Session } from "../session";
import { speakTextStream } from "../voice";

type BroadcastTask = {
  id: string;
  service_code: string;
  status: string;
  priority: string;
  room_id?: string | null;
  branch_name?: string | null;
  source_ai_name?: string | null;
  room_number?: string | null;
  summary?: string | null;
  created_at?: string | null;
};

/** 任务行的渲染数据：文案/兜底全在这里算好 */
export type BroadcastRow = {
  id: string;
  /** 来源 AI 名；未记录为空串 */
  aiName: string;
  /** 头像首字（无来源 AI 时为 "AI"） */
  aiInitial: string;
  /** 名字下方显示（无来源时 "—"） */
  aiNameText: string;
  /** 来源 AI 的 tooltip/无障碍文案 */
  aiHint: string;
  /** 房号；未绑房为 null */
  room: string | null;
  roomLabel: string;
  /** 分店名（主标题）；空则「未分店」 */
  branchText: string;
  serviceText: string;
  statusText: string;
  /** 时间 · 服务类目 · 优先级（已去空） */
  metaParts: string[];
  summary: string | null;
};

const POLL_MS = 4000;

function buildAnnouncement(task: BroadcastTask): string {
  const service = serviceLabel(task.service_code);
  // 有房间号才报房间号，没有就不提
  const roomNumber = task.room_number?.trim();
  const room = roomNumber ? t("房间 {room}，", { room: roomNumber }) : "";
  const ai = task.source_ai_name ? t("，来自 {name}", { name: task.source_ai_name }) : "";
  const summary = task.summary?.trim();
  return summary
    ? t("新任务提醒。{room}{service}{ai}。{summary}。请相关同事尽快处理。", { room, service, ai, summary })
    : t("新任务提醒。{room}{service}{ai}。请相关同事尽快处理。", { room, service, ai });
}

function toRow(task: BroadcastTask): BroadcastRow {
  const aiName = task.source_ai_name?.trim() || "";
  const room = task.room_number?.trim() || null;
  const serviceText = serviceLabel(task.service_code);
  return {
    id: task.id,
    aiName,
    aiInitial: (aiName || "AI").slice(0, 1),
    aiNameText: aiName || "—",
    aiHint: aiName ? t("来源 {name}", { name: aiName }) : t("未记录来源 AI"),
    room,
    roomLabel: room ? t("房间") : t("未绑房"),
    branchText: task.branch_name?.trim() || t("未分店"),
    serviceText,
    statusText: statusLabel(task.status),
    metaParts: [
      task.created_at ? formatDateTime(task.created_at) : null,
      serviceText,
      task.priority || null,
    ].filter((part): part is string => Boolean(part)),
    summary: task.summary ? task.summary : null,
  };
}

/**
 * 播报 AI：轮询本店任务，新任务串行语音播报（详细播报只播一遍，短叫号播两遍）。
 * 首轮只记录已有任务，不播报。
 */
export function useBroadcastAi(session: Session) {
  const api = useApi();
  const [tasks, setTasks] = useState<BroadcastTask[]>([]);
  const [lastAnnounced, setLastAnnounced] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const voiceEnabledRef = useRef(true);
  const tokenRef = useRef(session.accessToken);
  const announceChainRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
  }, [voiceEnabled]);
  useEffect(() => {
    tokenRef.current = session.accessToken;
  }, [session.accessToken]);

  const { hotelId, branchId, accountId } = session;

  useEffect(() => {
    let cancelled = false;
    let tickLock = false;
    let bootstrapped = false;
    const seen = new Set<string>();

    function enqueueAnnounce(task: BroadcastTask) {
      const text = buildAnnouncement(task);
      // 有摘要的详细播报只播一遍；短叫号可播两遍
      const times = task.summary?.trim() ? 1 : 2;
      announceChainRef.current = announceChainRef.current
        .then(async () => {
          if (!voiceEnabledRef.current) return;
          setSpeaking(true);
          try {
            for (let i = 0; i < times; i += 1) {
              if (!voiceEnabledRef.current) break;
              await speakTextStream({ token: tokenRef.current, text });
            }
            setLastAnnounced(text);
          } catch (err) {
            setError(errorMessage(err, t("播报失败")));
          } finally {
            setSpeaking(false);
          }
        })
        .catch(() => undefined);
    }

    async function tick() {
      if (tickLock) return;
      tickLock = true;
      try {
        const data = await api<{ items: BroadcastTask[] }>("/v1/tasks", {
          query: { hotel_id: hotelId, branch_id: branchId },
        });
        if (cancelled) return;
        const items = data.items ?? [];
        setTasks(items);
        if (!bootstrapped) {
          for (const item of items) seen.add(item.id);
          bootstrapped = true;
          return;
        }
        for (const item of items) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          enqueueAnnounce(item);
        }
      } catch {
        // keep polling
      } finally {
        tickLock = false;
      }
    }

    void tick();
    const timer = setInterval(() => {
      void tick();
    }, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [api, accountId, hotelId, branchId]);

  return {
    title: session.displayName,
    subtitle: t("播报 AI · 任务列表"),
    rows: tasks.map(toRow),
    sectionTitle: tasks.length ? t("当前任务 · {count}", { count: tasks.length }) : t("当前任务"),
    emptyText: t("当前没有可见任务。"),
    bannerText: speaking ? t("正在播报新任务…") : t("监听本店新任务；详细播报只播一遍，多单排队逐条播报。"),
    lastAnnounced,
    speaking,
    error,
    voiceEnabled,
    toggleVoiceEnabled: () => setVoiceEnabled((value) => !value),
  };
}

export type BroadcastAiView = ReturnType<typeof useBroadcastAi>;
