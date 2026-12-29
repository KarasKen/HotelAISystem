/** Shared domain enums — values are stable wire codes. */

export const AccountRole = {
  SYSTEM_ADMIN: "system_admin",
  OPS_ADMIN: "ops_admin",
  SUB_OPS_ADMIN: "sub_ops_admin",
  HOTEL_OWNER: "hotel_owner",
  /** 副总：老板之下、经理之上；能力接近老板，查看范围仅限管辖分店 */
  HOTEL_VP: "hotel_vp",
  BRANCH_ADMIN: "branch_admin",
  STAFF: "staff",
  /** 真人前台：可开放/退房住次 */
  FRONT_DESK: "front_desk",
  AI: "ai",
  GUEST: "guest",
} as const;
export type AccountRole = (typeof AccountRole)[keyof typeof AccountRole];

export const PLATFORM_ROLES = [
  AccountRole.SYSTEM_ADMIN,
  AccountRole.OPS_ADMIN,
  AccountRole.SUB_OPS_ADMIN,
] as const;

export const HOTEL_ROLES = [
  AccountRole.HOTEL_OWNER,
  AccountRole.HOTEL_VP,
  AccountRole.BRANCH_ADMIN,
  AccountRole.STAFF,
  AccountRole.FRONT_DESK,
  AccountRole.AI,
  AccountRole.GUEST,
] as const;

/** AI 实例用途：客房对客 / 前台接待 / 任务语音播报 */
export const AiKind = {
  ROOM: "room",
  FRONT_DESK: "front_desk",
  BROADCAST: "broadcast",
} as const;
export type AiKind = (typeof AiKind)[keyof typeof AiKind];

export const AccountStatus = {
  ACTIVE: "active",
  DISABLED: "disabled",
  PENDING: "pending",
} as const;
export type AccountStatus = (typeof AccountStatus)[keyof typeof AccountStatus];

export const ConversationType = {
  /** Guest ↔ AI business session */
  GUEST_AI: "guest_ai",
  /** AI → staff notification / coordination */
  AI_STAFF: "ai_staff",
  /** Staff ↔ staff work chat */
  STAFF_STAFF: "staff_staff",
} as const;
export type ConversationType = (typeof ConversationType)[keyof typeof ConversationType];

export const MessageSenderType = {
  ACCOUNT: "account",
  AI: "ai",
  SYSTEM: "system",
  STAFF: "staff",
  GUEST: "guest",
} as const;
export type MessageSenderType = (typeof MessageSenderType)[keyof typeof MessageSenderType];

export const MessageAction = {
  TEXT: "text",
  VOICE: "voice",
  SERVICE_INTENT: "service_intent",
  TASK_CARD: "task_card",
  SYSTEM_NOTICE: "system_notice",
  READ_RECEIPT: "read_receipt",
} as const;
export type MessageAction = (typeof MessageAction)[keyof typeof MessageAction];

export const TaskStatus = {
  PENDING_CONFIRM: "pending_confirm",
  PENDING_ACCEPT: "pending_accept",
  IN_SERVICE: "in_service",
  MANUAL_HANDLE: "manual_handle",
  PENDING_REVIEW: "pending_review",
  COMPLETED: "completed",
  CLOSED: "closed",
} as const;
export type TaskStatus = (typeof TaskStatus)[keyof typeof TaskStatus];

export const TaskChannel = {
  PAD: "pad",
  GUEST_APP: "guest_app",
  STAFF_APP: "staff_app",
  WEB: "web",
  FRONTDESK: "frontdesk",
  SYSTEM: "system",
} as const;
export type TaskChannel = (typeof TaskChannel)[keyof typeof TaskChannel];

export const TaskPriority = {
  LOW: "low",
  NORMAL: "normal",
  HIGH: "high",
  URGENT: "urgent",
} as const;
export type TaskPriority = (typeof TaskPriority)[keyof typeof TaskPriority];

export const TaskAction = {
  CONFIRM: "confirm",
  ACCEPT: "accept",
  START: "start",
  COMPLETE: "complete",
  REASSIGN: "reassign",
  ESCALATE_MANUAL: "escalate_manual",
  REQUEST_REVIEW: "request_review",
  RESOLVE_REVIEW: "resolve_review",
  REOPEN: "reopen",
  CANCEL: "cancel",
  CLOSE: "close",
} as const;
export type TaskAction = (typeof TaskAction)[keyof typeof TaskAction];

export const ServiceCode = {
  DELIVERY: "delivery",
  CLEANING: "cleaning",
  DINING: "dining",
  REPAIR: "repair",
  QUESTION: "question",
  /** 对客自由需求任务（无需酒店自建类目） */
  GUEST_SERVICE: "guest_service",
} as const;
export type ServiceCode = (typeof ServiceCode)[keyof typeof ServiceCode];

export const ErrorReasonCode = {
  VALIDATION_FAILED: "validation_failed",
  UNAUTHENTICATED: "unauthenticated",
  FORBIDDEN: "forbidden",
  NOT_FOUND: "not_found",
  CONFLICT: "conflict",
  VERSION_CONFLICT: "version_conflict",
  IDEMPOTENCY_REPLAY: "idempotency_replay",
  INVALID_ROLE: "invalid_role",
  INVALID_BRANCH_SCOPE: "invalid_branch_scope",
  INVALID_CONVERSATION_TYPE: "invalid_conversation_type",
  INVALID_MESSAGE_ACTION: "invalid_message_action",
  INVALID_TASK_STATUS: "invalid_task_status",
  INVALID_TASK_TRANSITION: "invalid_task_transition",
  SENSITIVE_DATA_DENIED: "sensitive_data_denied",
  ACCOUNT_DISABLED: "account_disabled",
  RATE_LIMITED: "rate_limited",
  DEPENDENCY_UNAVAILABLE: "dependency_unavailable",
  INTERNAL_ERROR: "internal_error",
} as const;
export type ErrorReasonCode = (typeof ErrorReasonCode)[keyof typeof ErrorReasonCode];

export const SensitiveCapability = {
  VIEW_POINTS: "view_points",
  VIEW_BALANCE: "view_balance",
  MANAGE_ACCOUNTS: "manage_accounts",
  VIEW_AUDIT: "view_audit",
} as const;
export type SensitiveCapability =
  (typeof SensitiveCapability)[keyof typeof SensitiveCapability];

export const ConfigLifecycle = {
  DRAFT: "draft",
  PUBLISHED: "published",
  DISABLED: "disabled",
} as const;
export type ConfigLifecycle = (typeof ConfigLifecycle)[keyof typeof ConfigLifecycle];

/** Conversation soft-archive lifecycle (stay checkout → recycle bin). */
export const ConversationArchiveStatus = {
  ACTIVE: "active",
  RECYCLED: "recycled",
  PURGED: "purged",
} as const;
export type ConversationArchiveStatus =
  (typeof ConversationArchiveStatus)[keyof typeof ConversationArchiveStatus];

/**
 * Task soft-archive lifecycle.
 * - active: open board
 * - completed_library: finished history (stats)
 * - recycled: unfinished after checkout (view-only, 30d purge)
 * - purged: storage reclaimed / owner cleared
 */
export const TaskArchiveStatus = {
  ACTIVE: "active",
  COMPLETED_LIBRARY: "completed_library",
  RECYCLED: "recycled",
  PURGED: "purged",
} as const;
export type TaskArchiveStatus = (typeof TaskArchiveStatus)[keyof typeof TaskArchiveStatus];

/** Recycle-bin hard purge window (product-frozen). */
export const RECYCLE_BIN_RETENTION_DAYS = 30;
