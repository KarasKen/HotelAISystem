import type { AuthPrincipal } from "@hotel/contracts";
import type { ConversationType } from "@hotel/domain";

export interface AccountTarget {
  id: string;
  hotel_owner_id: string;
  hotel_id: string | null;
  branch_id: string | null;
  role: string;
  created_by_admin_id: string | null;
  department_id?: string | null;
}

export interface ContactTarget {
  id: string;
  hotel_owner_id: string;
  hotel_id: string;
  branch_id: string;
  role: string;
  account_id: string | null;
  ai_instance_id: string | null;
  created_by_admin_id: string | null;
}

export interface MessageSendTarget {
  conversation_id: string;
  conversation_type: ConversationType;
  hotel_owner_id: string;
  hotel_id: string;
  branch_id: string;
  created_by_admin_id: string | null;
  member_can_send: boolean;
  target_is_ai: boolean;
}

export interface TaskTarget {
  id: string;
  hotel_owner_id: string;
  hotel_id: string;
  branch_id: string;
  source_ai_created_by_admin_id: string | null;
  assignee_id: string | null;
  department_id: string | null;
}

export type PolicyPrincipal = AuthPrincipal;

export type PolicyDecision =
  | { allowed: true }
  | { allowed: false; reason: string };
