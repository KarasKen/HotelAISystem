import { Injectable, Logger } from "@nestjs/common";
import type { Account } from "@prisma/client";
import {
  AuthPurpose,
  type AuthPrincipal,
  type LoginRequest,
  type LoginResponse,
  parseContract,
  loginRequestSchema,
  refreshRequestSchema,
} from "@hotel/contracts";
import { AccountRole, AccountStatus, ErrorReasonCode, SensitiveCapability } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { PrismaService } from "../../prisma/prisma.service";
import { PasswordService } from "./password.service";
import { TokenService } from "./token.service";
import { loadApiEnv } from "@hotel/config";

const STAFF_DENIED_CAPABILITIES = new Set<string>([
  SensitiveCapability.MANAGE_ACCOUNTS,
  SensitiveCapability.VIEW_POINTS,
  SensitiveCapability.VIEW_BALANCE,
  SensitiveCapability.VIEW_AUDIT,
]);

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly env = loadApiEnv();

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
  ) {}

  async login(raw: unknown): Promise<LoginResponse> {
    const input = parseContract(loginRequestSchema, raw, "Invalid login request");
    const account = await this.findAccountForLogin(input);
    await this.assertCredentials(account, input.password);
    this.assertAccountActive(account);
    this.assertPurposeMatchesRole(input.purpose, account.role);

    const capabilities = this.capabilitiesFor(input.purpose, account);
    const sessionId = this.tokens.newSessionId();
    const pair = this.tokens.buildTokenPair({
      accountId: account.id,
      hotelOwnerId: account.hotelOwnerId,
      hotelId: account.hotelId,
      branchId: account.branchId,
      role: account.role,
      purpose: input.purpose,
      sessionVersion: account.sessionVersion,
      capabilities,
      sessionId,
    });

    await this.prisma.authSession.create({
      data: {
        id: sessionId,
        accountId: account.id,
        purpose: input.purpose,
        refreshTokenHash: this.tokens.hashRefreshToken(pair.refresh_token),
        sessionVersion: account.sessionVersion,
        expiresAt: new Date(Date.now() + this.env.JWT_REFRESH_TTL_SECONDS * 1000),
      },
    });

    this.logger.log(`login ok account=${account.id} purpose=${input.purpose}`);

    return {
      tokens: pair,
      principal: this.toPrincipal(account, input.purpose, capabilities),
      account: {
        id: account.id,
        display_name: account.displayName,
        role: account.role as LoginResponse["account"]["role"],
        status: account.status,
      },
    };
  }

  async refresh(raw: unknown): Promise<LoginResponse> {
    const input = parseContract(refreshRequestSchema, raw, "Invalid refresh request");
    const payload = this.tokens.verifyRefresh(input.refresh_token);
    const hash = this.tokens.hashRefreshToken(input.refresh_token);

    const session = await this.prisma.authSession.findUnique({
      where: { refreshTokenHash: hash },
    });
    if (!session || session.revokedAt || session.expiresAt.getTime() < Date.now()) {
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Refresh session is not active");
    }

    const account = await this.prisma.account.findUnique({ where: { id: payload.account_id } });
    if (!account) {
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Account not found");
    }
    this.assertAccountActive(account);
    if (account.sessionVersion !== payload.session_version) {
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Session has been revoked");
    }

    await this.prisma.authSession.update({
      where: { id: session.id },
      data: { revokedAt: new Date() },
    });

    const capabilities = this.capabilitiesFor(payload.purpose, account);
    const sessionId = this.tokens.newSessionId();
    const pair = this.tokens.buildTokenPair({
      accountId: account.id,
      hotelOwnerId: account.hotelOwnerId,
      hotelId: account.hotelId,
      branchId: account.branchId,
      role: account.role,
      purpose: payload.purpose,
      sessionVersion: account.sessionVersion,
      capabilities,
      sessionId,
    });

    await this.prisma.authSession.create({
      data: {
        id: sessionId,
        accountId: account.id,
        purpose: payload.purpose,
        refreshTokenHash: this.tokens.hashRefreshToken(pair.refresh_token),
        sessionVersion: account.sessionVersion,
        expiresAt: new Date(Date.now() + this.env.JWT_REFRESH_TTL_SECONDS * 1000),
      },
    });

    return {
      tokens: pair,
      principal: this.toPrincipal(account, payload.purpose, capabilities),
      account: {
        id: account.id,
        display_name: account.displayName,
        role: account.role as LoginResponse["account"]["role"],
        status: account.status,
      },
    };
  }

  async logout(accountId: string, refreshToken?: string): Promise<void> {
    if (refreshToken) {
      const hash = this.tokens.hashRefreshToken(refreshToken);
      await this.prisma.authSession.updateMany({
        where: { accountId, refreshTokenHash: hash, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return;
    }
    await this.prisma.authSession.updateMany({
      where: { accountId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Bump session_version to invalidate all outstanding access tokens. */
  async revokeAllSessions(accountId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.account.update({
        where: { id: accountId },
        data: { sessionVersion: { increment: 1 } },
      });
      await tx.authSession.updateMany({
        where: { accountId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });
  }

  async resolveAccessToken(authorizationHeader?: string): Promise<AuthPrincipal> {
    if (!authorizationHeader?.startsWith("Bearer ")) {
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Missing bearer token");
    }
    const token = authorizationHeader.slice("Bearer ".length).trim();
    const payload = this.tokens.verifyAccess(token);
    const account = await this.prisma.account.findUnique({ where: { id: payload.account_id } });
    if (!account) {
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Account not found");
    }
    this.assertAccountActive(account);
    if (account.sessionVersion !== payload.session_version) {
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Session has been revoked");
    }
    return {
      account_id: payload.account_id,
      hotel_owner_id: payload.hotel_owner_id,
      hotel_id: payload.hotel_id,
      branch_id: payload.branch_id,
      role: payload.role as AuthPrincipal["role"],
      purpose: payload.purpose,
      session_version: payload.session_version,
      capabilities: payload.capabilities,
    };
  }

  private async findAccountForLogin(input: LoginRequest): Promise<Account> {
    const account = await this.prisma.account.findFirst({
      where: {
        loginName: input.login_name,
        ...(input.hotel_id ? { hotelId: input.hotel_id } : {}),
      },
    });
    if (!account || !account.passwordHash) {
      // Do not reveal whether login_name exists.
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Invalid credentials");
    }
    return account;
  }

  private async assertCredentials(account: Account, password: string): Promise<void> {
    const ok = account.passwordHash
      ? await this.passwords.verify(password, account.passwordHash)
      : false;
    if (!ok) {
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Invalid credentials");
    }
  }

  private assertAccountActive(account: Account): void {
    if (account.status !== AccountStatus.ACTIVE) {
      throw new PersistenceError(ErrorReasonCode.ACCOUNT_DISABLED, "Account is disabled");
    }
  }

  private assertPurposeMatchesRole(purpose: AuthPurpose, role: string): void {
    const map: Record<AuthPurpose, string[]> = {
      [AuthPurpose.OPS]: [
        AccountRole.SYSTEM_ADMIN,
        AccountRole.OPS_ADMIN,
        AccountRole.SUB_OPS_ADMIN,
      ],
      [AuthPurpose.HOTEL_OWNER]: [AccountRole.HOTEL_OWNER],
      [AuthPurpose.BRANCH_ADMIN]: [AccountRole.BRANCH_ADMIN],
      [AuthPurpose.STAFF]: [AccountRole.STAFF],
      [AuthPurpose.AI]: [AccountRole.AI],
      [AuthPurpose.GUEST]: [AccountRole.GUEST],
    };
    if (!map[purpose].includes(role)) {
      throw new PersistenceError(
        ErrorReasonCode.UNAUTHENTICATED,
        "Credential purpose does not match account role",
      );
    }
  }

  private capabilitiesFor(purpose: AuthPurpose, account: Account): string[] {
    const base = [...account.capabilities];
    if (purpose === AuthPurpose.STAFF || account.role === AccountRole.STAFF) {
      return base.filter((cap) => !STAFF_DENIED_CAPABILITIES.has(cap));
    }
    if (purpose === AuthPurpose.HOTEL_OWNER || account.role === AccountRole.HOTEL_OWNER) {
      for (const cap of [
        SensitiveCapability.VIEW_POINTS,
        SensitiveCapability.VIEW_BALANCE,
        SensitiveCapability.MANAGE_ACCOUNTS,
        SensitiveCapability.VIEW_AUDIT,
      ]) {
        if (!base.includes(cap)) base.push(cap);
      }
    }
    return base;
  }

  private toPrincipal(
    account: Account,
    purpose: AuthPurpose,
    capabilities: string[],
  ): AuthPrincipal {
    return {
      account_id: account.id,
      hotel_owner_id: account.hotelOwnerId,
      hotel_id: account.hotelId,
      branch_id: account.branchId,
      role: account.role as AuthPrincipal["role"],
      purpose,
      session_version: account.sessionVersion,
      capabilities,
    };
  }
}
