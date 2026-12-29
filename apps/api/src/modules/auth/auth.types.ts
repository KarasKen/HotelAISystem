import type { AuthPurpose } from "@hotel/contracts";

export interface AccessTokenPayload {
  typ: "access";
  sub: string;
  account_id: string;
  hotel_owner_id: string | null;
  hotel_id: string | null;
  branch_id: string | null;
  role: string;
  purpose: AuthPurpose;
  session_version: number;
  capabilities: string[];
}

export interface RefreshTokenPayload {
  typ: "refresh";
  sub: string;
  account_id: string;
  purpose: AuthPurpose;
  session_version: number;
  sid: string;
}
