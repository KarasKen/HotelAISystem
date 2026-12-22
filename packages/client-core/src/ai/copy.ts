/** 对客 AI 页的文案与纯函数（两端共用；UI 只渲染，不再各写一份） */

import { t, tk } from "../i18n";
import { avatarText, OPEN_TASK_STATUS, serviceLabel } from "../labels";

export type ChatTurn = {
  id: string;
  role: "guest" | "ai";
  body: string;
  /** ISO 时间；没有则不做时间条 */
  createdAt?: string;
  /** AI 回复已被旅客插话打断（body 已带「（已打断）」），避免重复追加 */
  interrupted?: boolean;
};

export type GuestTaskItem = {
  id: string;
  service_code: string;
  status: string;
  room_id: string | null;
  summary?: string | null;
};

export type GuestNotice = {
  id: string;
  kind: "service" | "hotel";
  /** 跑马灯左侧标签 */
  label: string;
  text: string;
};

/** 任务状态（对客口吻，与看板 STATUS_LABEL 不同） */
export const STATUS_HINT: Record<string, string> = {
  pending_confirm: tk("待确认"),
  pending_accept: tk("已派遣·待接单"),
  in_service: tk("服务中"),
  manual_handle: tk("人工处理中"),
  pending_review: tk("待您确认"),
};

const HOTEL_NOTICES: GuestNotice[] = [
  { id: "hotel-quiet", kind: "hotel", label: tk("酒店公告"), text: tk("酒店通知：23:00–07:00 请保持安静") },
];

/** 客房 AI 未开放住次时的欢迎语 */
export const CLOSED_STAY_WELCOME = tk("本房尚未开放住次，智能服务暂未接通。请前台或经理开放后再使用。");
export const CLOSED_STAY_BANNER = tk(
  "未开放住次：大模型与语音服务未接通。请前台 / 经理在客房 AI 会话中下达开放。",
);
export const CLOSED_STAY_SUBTITLE = tk("客房 AI · 未开放（模型未接通）");
export const MIC_METER_HINT = tk("与系统「声音→输入」实时对齐；说话时音量条应跳动，停顿约 1 秒自动发送");

export function avatarLetter(name: string): string {
  return avatarText(name, "A");
}

export function welcomeFor(aiKind: string | undefined, isGuest: boolean): string {
  if (isGuest) return t("您好，我是房间 AI。外出时也可继续点餐、报修或咨询。");
  if (aiKind === "front_desk") {
    return t("您好，我是酒店前台 AI。可以为您介绍酒店设施、餐饮与周边；客房送物请联系房间里的客房 AI。");
  }
  return t("您好，我是本房 AI 服务员。直接告诉我需要什么即可。");
}

export function subtitleFor(aiKind: string | undefined, isGuest: boolean): string {
  if (isGuest) return t("旅客远程 · 单页");
  if (aiKind === "front_desk") return t("前台 AI · 接待单页");
  return t("客房 AI · 对客单页");
}

/** 对客状态短语；未知状态原样返回 */
export function statusHint(status: string): string {
  const hint = STATUS_HINT[status];
  return hint ? t(hint) : status;
}

/** 本房进行中的服务 + 酒店公告，供跑马灯轮播 */
export function buildNotices(tasks: GuestTaskItem[], roomId: string | undefined): GuestNotice[] {
  const service: GuestNotice[] = tasks
    .filter((task) => OPEN_TASK_STATUS.has(task.status))
    .filter((task) => !roomId || !task.room_id || task.room_id === roomId)
    .map((task) => {
      const label = serviceLabel(task.service_code);
      const status = statusHint(task.status);
      const summary = task.summary?.trim();
      return {
        id: task.id,
        kind: "service" as const,
        label: t("本房服务"),
        text: summary ? `${label} · ${status} · ${summary}` : `${label} · ${status}`,
      };
    });
  const hotel = HOTEL_NOTICES.map((notice) => ({ ...notice, label: t(notice.label), text: t(notice.text) }));
  return [...service, ...hotel];
}

/** 标记 AI 回复被打断：正文后补「（已打断）」，已标记过的不重复追加 */
export function markInterrupted(turn: ChatTurn): ChatTurn {
  if (turn.interrupted) return turn;
  const text = turn.body.replace(/…$/, "").trim() || t("好的");
  return { ...turn, interrupted: true, body: t("{text}（已打断）", { text }) };
}

/** 一句话是否只是尾音/标点（不应自动发送，也不应打断 AI） */
export function isTrivialUtterance(content: string): boolean {
  const compact = content.replace(/\s+/g, "");
  return compact.length <= 1 || /^[\p{P}\p{S}]+$/u.test(compact);
}

export type TurnDonePayload = {
  intent?: { reply_text?: string };
  knowledge?: { reply_text?: string };
  safety?: { reply_text?: string };
  reply_text?: string;
};

export function replyFromDone(res: TurnDonePayload): string {
  return (
    res.intent?.reply_text ??
    res.knowledge?.reply_text ??
    res.safety?.reply_text ??
    res.reply_text ??
    t("已收到，正在为您安排。")
  );
}
