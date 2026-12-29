/** 微信式聊天工作台：服务端数据结构与视图模型类型 */

export type ChatPerson = {
  person_id: string;
  kind: "account" | "ai";
  account_id: string | null;
  ai_instance_id: string | null;
  ai_kind?: string | null;
  stay_open?: boolean | null;
  /** 对应账号当前是否在线。缺省按在线处理，避免旧数据误标。 */
  online?: boolean;
  display_name: string;
  /** 头像 id；没有则用文字头像 */
  avatar_id?: string | null;
  role: string;
  branch_id: string | null;
  branch_name: string | null;
  unread_count?: number;
};

export type ChatInboxSession = {
  session_key: string;
  kind: "direct" | "group" | "ai";
  conversation_id: string | null;
  title: string;
  avatar_id?: string | null;
  subtitle: string;
  role: string;
  unread_count: number;
  pinned: boolean;
  last_message: string;
  last_message_at: string;
  peer_account_id: string | null;
  peer_ai_instance_id: string | null;
  ai_kind?: string | null;
  stay_open?: boolean | null;
  /** 对端账号是否在线。群聊为 null。 */
  online?: boolean | null;
  branch_id: string | null;
  branch_name: string | null;
  open_task_count: number;
  can_send: boolean;
};

export type ChatBranch = { branch_id: string; display_name: string };

export type ChatInbox = {
  people: ChatPerson[];
  branches: ChatBranch[];
  sessions: ChatInboxSession[];
};

export type ChatThreadMessage = {
  message_id: string;
  sender_account_id: string | null;
  sender_display_name?: string;
  sender_avatar_id?: string | null;
  body: string;
  action: string;
  media_id?: string | null;
  media_duration_ms?: number | null;
  media_mime?: string | null;
  media_byte_size?: number | null;
  created_at: string;
};

export type ChatTask = {
  id: string;
  service_code: string;
  status: string;
  priority: string;
  version: number;
  room_id: string | null;
  branch_id?: string | null;
  branch_name?: string | null;
  source_ai_name?: string | null;
  source_ai_avatar_id?: string | null;
  room_number?: string | null;
  summary?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
};

export type ChatOpenConversation = {
  conversation_id: string;
  title: string;
  role: string;
  kind: string;
  can_send: boolean;
  peer_account_id?: string | null;
  peer_avatar_id?: string | null;
  peer_ai_instance_id?: string | null;
  ai_kind?: string | null;
  stay_open?: boolean | null;
  tasks: ChatTask[];
  member_names?: string[];
};

export type ChatRecycleChat = {
  id: string;
  branch_name?: string | null;
  room_id?: string | null;
  room_number?: string | null;
  recycled_at?: string | null;
  preview: Array<{ body: string }>;
};

export type ChatTab = "messages" | "contacts" | "tasks" | "settings";
export type ChatContactMode = "all" | "branch";

export type ChatTaskFilter =
  | "all"
  | "pending_accept"
  | "in_service"
  | "manual_handle"
  | "completed_library"
  | "recycle";

// ---------- 视图模型：UI 只读这些字段摆放 ----------

export type ChatSessionRowView = {
  key: string;
  session: ChatInboxSession;
  title: string;
  isGroup: boolean;
  isAi: boolean;
  avatarText: string;
  /** 头像图 id；没有则显示文字头像 */
  avatarId: string | null;
  roleClass: string;
  /** 统一灰显（客房 AI 未开放住次）：文字头像和图片头像都置灰 */
  closed: boolean;
  /** 对端不在线。在线时保持原样，不另加标记。 */
  offline: boolean;
  /** 显示用置顶（用户置顶或服务端置顶） */
  pinned: boolean;
  /** 本机用户置顶 */
  userPinned: boolean;
  preview: string;
  timeLabel: string;
  unread: number;
  unreadLabel: string;
};

export type ChatPersonRowView = {
  key: string;
  person: ChatPerson;
  name: string;
  avatarText: string;
  avatarId: string | null;
  roleClass: string;
  closed: boolean;
  /** 对端不在线。在线时保持原样，不另加标记。 */
  offline: boolean;
  subtitle: string;
  unread: number;
  unreadLabel: string;
};

export type ChatContactGroupView = { title: string; items: ChatPersonRowView[] };

export type ChatMessageView = {
  id: string;
  mine: boolean;
  senderName: string;
  avatarText: string;
  avatarId: string | null;
  body: string;
  isTaskCard: boolean;
  isVoice: boolean;
  mediaId: string | null;
  voiceDurationMs: number;
  voiceDurationLabel: string;
  /** ISO 时间；时间条与窗口裁剪用 */
  createdAt: string | null;
  /** 真人聊天：可把这条原文翻成当前界面语言 */
  canTranslate: boolean;
  translating: boolean;
  translatedText: string | null;
  translateLabel: string;
  /** 真人聊天：语音可转成当前界面语言的文字 */
  canTranscribe: boolean;
  transcribing: boolean;
  transcriptText: string | null;
  transcribeLabel: string;
};

/** 统一发出去的消息：文本 / 语音 / 任务卡 */
export type OutgoingChatMessage =
  | { kind: "text"; text: string }
  | { kind: "voice"; mime: string; dataBase64: string; durationMs: number }
  | { kind: "task_card"; text: string };

export type ChatRelatedTaskView = {
  id: string;
  task: ChatTask;
  text: string;
  /** 是否可「发到会话」 */
  canSendCard: boolean;
};

export type ChatStayCommandsView = {
  aiInstanceId: string;
  title: string;
  stayOpen: boolean | null;
  statusText: string;
  openLabel: string;
  checkoutLabel: string;
  checkoutArmed: boolean;
  busy: boolean;
};

export type ChatHeaderView = {
  title: string;
  subtitle: string;
  canSend: boolean;
  readonlyHint: string;
};

export type ChatTaskRowView = {
  id: string;
  task: ChatTask;
  serviceName: string;
  statusName: string;
  createdLabel: string;
  branchName: string;
  priority: string;
  summary: string;
  /** 来源 AI 名（可空） */
  aiName: string;
  aiAvatar: string;
  aiAvatarId: string | null;
  aiTitle: string;
  roomNumber: string;
  roomBadge: string;
  roomLabel: string;
  roomTitle: string;
  roomMissing: boolean;
  canAct: boolean;
};

export type ChatRecycleChatView = {
  id: string;
  roomText: string;
  timeLabel: string;
  branchName: string;
  previewText: string;
};

export type ChatTaskPagerView = {
  page: number;
  pageCount: number;
  total: number;
  input: string;
  setInput: (value: string) => void;
  canPrev: boolean;
  canNext: boolean;
  prev: () => void;
  next: () => void;
  /** 不传则使用输入框里的页码 */
  goto: (raw?: number | string) => void;
  summaryText: string;
};
