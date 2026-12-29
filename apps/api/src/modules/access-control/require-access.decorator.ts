import { SetMetadata } from "@nestjs/common";

export const ACCESS_META_KEY = "hotel_access_meta";

export type AccessAction =
  | "manage_account"
  | "view_contact"
  | "send_message"
  | "view_task"
  | "view_sensitive";

export interface AccessRequirement {
  action: AccessAction;
}

export const RequireAccess = (action: AccessAction) =>
  SetMetadata(ACCESS_META_KEY, { action } satisfies AccessRequirement);
