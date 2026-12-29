import type {
  AccountId,
  AIInstanceId,
  BranchId,
  ConfigVersionId,
  ContactId,
  ConversationId,
  DepartmentId,
  GuestBindingId,
  HotelId,
  HotelOwnerId,
  MessageId,
  NotificationId,
  PadDeviceId,
  RoomId,
  ServiceItemId,
  StayId,
  TaskEventId,
  TaskId,
} from "./ids.js";
import type {
  AccountRole,
  AccountStatus,
  ConversationArchiveStatus,
  ConversationType,
  MessageAction,
  MessageSenderType,
  ServiceCode,
  SensitiveCapability,
  TaskAction,
  TaskArchiveStatus,
  TaskChannel,
  TaskPriority,
  TaskStatus,
} from "./enums.js";

/** ISO 8601 timestamp string (e.g. 2026-12-10T11:00:00.000Z). */
export type IsoDateTime = string;

export interface DisplayNamed {
  /** Stable opaque ID */
  id: string;
  /** Human-readable label — never used as a join key */
  display_name: string;
}

export interface HotelOwnerAccount extends DisplayNamed {
  id: HotelOwnerId;
  hotel_owner_id: HotelOwnerId;
  hotel_id: HotelId;
  status: AccountStatus;
  created_at: IsoDateTime;
  updated_at: IsoDateTime;
}

export interface HotelBranch extends DisplayNamed {
  id: BranchId;
  hotel_owner_id: HotelOwnerId;
  hotel_id: HotelId;
  branch_id: BranchId;
  status: AccountStatus;
  created_at: IsoDateTime;
  updated_at: IsoDateTime;
}

export interface Account extends DisplayNamed {
  id: AccountId;
  hotel_owner_id: HotelOwnerId;
  hotel_id: HotelId;
  branch_id: BranchId | null;
  role: AccountRole;
  created_by_admin_id: AccountId | null;
  status: AccountStatus;
  department_id: DepartmentId | null;
  capabilities: SensitiveCapability[];
  session_version: number;
  created_at: IsoDateTime;
  updated_at: IsoDateTime;
}

export interface Room extends DisplayNamed {
  id: RoomId;
  hotel_owner_id: HotelOwnerId;
  hotel_id: HotelId;
  branch_id: BranchId;
  /** Room number is NOT a global key — scoped by hotel_id */
  room_number: string;
  created_at: IsoDateTime;
  updated_at: IsoDateTime;
}

export interface PadDevice extends DisplayNamed {
  id: PadDeviceId;
  hotel_owner_id: HotelOwnerId;
  hotel_id: HotelId;
  branch_id: BranchId;
  device_code: string;
  room_id: RoomId | null;
  created_at: IsoDateTime;
  updated_at: IsoDateTime;
}

export interface AIInstance extends DisplayNamed {
  id: AIInstanceId;
  hotel_owner_id: HotelOwnerId;
  hotel_id: HotelId;
  branch_id: BranchId;
  created_by_admin_id: AccountId;
  role: Extract<AccountRole, "ai">;
  persona_version_id: ConfigVersionId | null;
  knowledge_version_id: ConfigVersionId | null;
  skill_version_id: ConfigVersionId | null;
  room_id: RoomId | null;
  status: AccountStatus;
  created_at: IsoDateTime;
  updated_at: IsoDateTime;
}

export interface Stay {
  id: StayId;
  hotel_owner_id: HotelOwnerId;
  hotel_id: HotelId;
  branch_id: BranchId;
  room_id: RoomId;
  check_in_at: IsoDateTime;
  check_out_at: IsoDateTime | null;
  status: "active" | "checked_out" | "cancelled";
  created_at: IsoDateTime;
  updated_at: IsoDateTime;
}

export interface GuestBinding {
  id: GuestBindingId;
  hotel_owner_id: HotelOwnerId;
  hotel_id: HotelId;
  branch_id: BranchId;
  stay_id: StayId;
  guest_account_id: AccountId;
  room_id: RoomId;
  bound_at: IsoDateTime;
  unbound_at: IsoDateTime | null;
  created_at: IsoDateTime;
}

export interface Contact extends DisplayNamed {
  id: ContactId;
  hotel_owner_id: HotelOwnerId;
  hotel_id: HotelId;
  branch_id: BranchId;
  account_id: AccountId | null;
  ai_instance_id: AIInstanceId | null;
  role: AccountRole;
  created_by_admin_id: AccountId | null;
  created_at: IsoDateTime;
  updated_at: IsoDateTime;
}

export interface Conversation {
  id: ConversationId;
  hotel_owner_id: HotelOwnerId;
  hotel_id: HotelId;
  branch_id: BranchId;
  type: ConversationType;
  created_by_admin_id: AccountId | null;
  stay_id: StayId | null;
  archive_status: ConversationArchiveStatus;
  recycled_at: IsoDateTime | null;
  last_message_at: IsoDateTime | null;
  created_at: IsoDateTime;
  updated_at: IsoDateTime;
}

export interface ConversationMember {
  conversation_id: ConversationId;
  account_id: AccountId;
  unread_count: number;
  last_read_message_id: MessageId | null;
  can_send: boolean;
  joined_at: IsoDateTime;
}

export interface Message {
  id: MessageId;
  conversation_id: ConversationId;
  hotel_owner_id: HotelOwnerId;
  hotel_id: HotelId;
  branch_id: BranchId;
  sender_type: MessageSenderType;
  sender_account_id: AccountId | null;
  receiver_account_id: AccountId | null;
  client_message_id: string;
  action: MessageAction;
  body: string;
  /** 语音等附件 id；纯文本为空 */
  media_id?: string | null;
  created_at: IsoDateTime;
}

export interface ServiceItem extends DisplayNamed {
  id: ServiceItemId;
  hotel_owner_id: HotelOwnerId;
  hotel_id: HotelId;
  branch_id: BranchId | null;
  code: ServiceCode;
  department_id: DepartmentId | null;
  config_version_id: ConfigVersionId | null;
  created_at: IsoDateTime;
  updated_at: IsoDateTime;
}

export interface Task {
  id: TaskId;
  hotel_owner_id: HotelOwnerId;
  hotel_id: HotelId;
  branch_id: BranchId;
  /** Snapshot of AI creator ownership at creation time */
  source_ai_created_by_admin_id: AccountId | null;
  source_ai_instance_id: AIInstanceId | null;
  service_item_id: ServiceItemId;
  service_code: ServiceCode;
  status: TaskStatus;
  channel: TaskChannel;
  priority: TaskPriority;
  room_id: RoomId | null;
  stay_id: StayId | null;
  assignee_id: AccountId | null;
  department_id: DepartmentId | null;
  archive_status: TaskArchiveStatus;
  recycled_at: IsoDateTime | null;
  completed_library_at: IsoDateTime | null;
  version: number;
  created_at: IsoDateTime;
  updated_at: IsoDateTime;
}

export interface TaskEvent {
  id: TaskEventId;
  task_id: TaskId;
  hotel_owner_id: HotelOwnerId;
  hotel_id: HotelId;
  branch_id: BranchId;
  from_status: TaskStatus | null;
  to_status: TaskStatus;
  action: TaskAction;
  actor_account_id: AccountId | null;
  reason_code: string | null;
  reason_text: string | null;
  created_at: IsoDateTime;
}

export interface Notification {
  id: NotificationId;
  hotel_owner_id: HotelOwnerId;
  hotel_id: HotelId;
  branch_id: BranchId;
  recipient_account_id: AccountId;
  title: string;
  body: string;
  task_id: TaskId | null;
  conversation_id: ConversationId | null;
  read_at: IsoDateTime | null;
  created_at: IsoDateTime;
}

/** Sensitive commercial fields — only hotel owner may view. */
export interface SensitiveHotelFinance {
  hotel_owner_id: HotelOwnerId;
  hotel_id: HotelId;
  points_balance: number;
  money_balance_cents: number;
}
