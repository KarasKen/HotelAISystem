import { createHash, randomBytes } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { sign, verify } from "jsonwebtoken";
import { loadApiEnv } from "@hotel/config";
import type { AuthPurpose, TokenPair } from "@hotel/contracts";
import { ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import type { AccessTokenPayload, RefreshTokenPayload } from "./auth.types";

@Injectable()
export class TokenService {
  private readonly env = loadApiEnv();

  signAccess(payload: Omit<AccessTokenPayload, "typ">): string {
    const body: AccessTokenPayload = { ...payload, typ: "access" };
    return sign(body, this.env.JWT_ACCESS_SECRET, {
      expiresIn: this.env.JWT_ACCESS_TTL_SECONDS,
    });
  }

  signRefresh(payload: Omit<RefreshTokenPayload, "typ">): string {
    const body: RefreshTokenPayload = { ...payload, typ: "refresh" };
    return sign(body, this.env.JWT_REFRESH_SECRET, {
      expiresIn: this.env.JWT_REFRESH_TTL_SECONDS,
    });
  }

  verifyAccess(token: string): AccessTokenPayload {
    try {
      const payload = verify(token, this.env.JWT_ACCESS_SECRET) as AccessTokenPayload;
      if (payload.typ !== "access") {
        throw new Error("wrong token type");
      }
      return payload;
    } catch {
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Invalid access token");
    }
  }

  verifyRefresh(token: string): RefreshTokenPayload {
    try {
      const payload = verify(token, this.env.JWT_REFRESH_SECRET) as RefreshTokenPayload;
      if (payload.typ !== "refresh") {
        throw new Error("wrong token type");
      }
      return payload;
    } catch {
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Invalid refresh token");
    }
  }

  hashRefreshToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }

  newSessionId(): string {
    return randomBytes(16).toString("hex");
  }

  buildTokenPair(input: {
    accountId: string;
    hotelOwnerId: string | null;
    hotelId: string | null;
    branchId: string | null;
    role: string;
    purpose: AuthPurpose;
    sessionVersion: number;
    capabilities: string[];
    sessionId: string;
  }): TokenPair {
    const access_token = this.signAccess({
      sub: input.accountId,
      account_id: input.accountId,
      hotel_owner_id: input.hotelOwnerId,
      hotel_id: input.hotelId,
      branch_id: input.branchId,
      role: input.role,
      purpose: input.purpose,
      session_version: input.sessionVersion,
      capabilities: input.capabilities,
    });
    const refresh_token = this.signRefresh({
      sub: input.accountId,
      account_id: input.accountId,
      purpose: input.purpose,
      session_version: input.sessionVersion,
      sid: input.sessionId,
    });
    return {
      access_token,
      refresh_token,
      token_type: "Bearer",
      expires_in: this.env.JWT_ACCESS_TTL_SECONDS,
    };
  }
}
