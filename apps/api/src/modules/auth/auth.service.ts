import { Injectable } from "@nestjs/common";
import type { Account } from "@prisma/client";
import {
  AuthPurpose,
  type AuthPrincipal,
  type LoginRequest,
  type LoginResponse,
  parseContract,
  changePasswordRequestSchema,
  verifyPasswordRequestSchema,
  bindSendSchema,
  bindEmailSchema,
  bindPhoneSchema,
  loginOtpRequestSchema,
  loginRequestSchema,
  recoverConfirmSchema,
  recoverStartSchema,
  refreshRequestSchema,
  registerRequestSchema,
} from "@hotel/contracts";
import { normalizeEmail, normalizePhone } from "./contact";
import { VerificationService } from "./verification.service";
import { AccountRole, AccountStatus, ErrorReasonCode, SensitiveCapability } from "@hotel/domain";
import { normalizeLocale } from "../translate/locale";
import { PersistenceError } from "../../common/persistence/errors";
import { PrismaService } from "../../prisma/prisma.service";
import { PasswordService } from "./password.service";
import { TokenService } from "./token.service";
import { loadApiEnv } from "@hotel/config";
import { generatePublicHotelId, isPublicHotelIdConflict } from "../organization/public-hotel-id";

const STAFF_DENIED_CAPABILITIES = new Set<string>([
  SensitiveCapability.MANAGE_ACCOUNTS,
  SensitiveCapability.VIEW_POINTS,
  SensitiveCapability.VIEW_BALANCE,
  SensitiveCapability.VIEW_AUDIT,
]);

const HOTEL_ID_LOGIN_ROLES = new Set<string>([
  AccountRole.BRANCH_ADMIN,
  AccountRole.STAFF,
  AccountRole.FRONT_DESK,
  AccountRole.AI,
]);

/** 平台侧账号：只能从平台工作台（client=platform）登录，酒店侧各端一律不放行 */
const PLATFORM_LOGIN_ROLES = [
  AccountRole.SYSTEM_ADMIN,
  AccountRole.OPS_ADMIN,
  AccountRole.SUB_OPS_ADMIN,
] as const;

function isPlatformRole(role: string): boolean {
  return (PLATFORM_LOGIN_ROLES as readonly string[]).includes(role);
}

const OWNER_LOGIN_ROLES = [
  AccountRole.HOTEL_OWNER,
  AccountRole.SYSTEM_ADMIN,
  AccountRole.OPS_ADMIN,
  AccountRole.SUB_OPS_ADMIN,
];

export function normalizePublicHotelId(value: string): string {
  return value.trim().toLowerCase();
}

export function isPublicHotelId(value: string): boolean {
  return /^[a-z0-9_\-\u4e00-\u9fff]{2,32}$/.test(value);
}

@Injectable()
export class AuthService {
  private readonly env = loadApiEnv();

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly verification: VerificationService,
    private readonly tokens: TokenService,
  ) {}

  private assertLocalQuickLogin(remoteAddress?: string): void {
    if (this.env.NODE_ENV === "production") {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "快速登录仅用于本机测试");
    }
    const address = remoteAddress ?? "";
    const local =
      address === "127.0.0.1" ||
      address === "::1" ||
      address === "::ffff:127.0.0.1" ||
      address.endsWith("127.0.0.1");
    if (!local) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "快速登录仅用于本机测试");
    }
  }

  async listQuickAccounts(ownerLogin: string, remoteAddress?: string) {
    this.assertLocalQuickLogin(remoteAddress);
    const loginName = ownerLogin.trim();
    const owner = await this.prisma.account.findFirst({
      where: { loginName, role: AccountRole.HOTEL_OWNER },
    });
    if (!owner) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "没有找到这个酒店账号");
    }
    const accounts = await this.prisma.account.findMany({
      where: {
        hotelOwnerId: owner.hotelOwnerId,
        status: AccountStatus.ACTIVE,
        loginName: { not: null },
        passwordHash: { not: null },
      },
      orderBy: [{ role: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        loginName: true,
        displayName: true,
        role: true,
      },
    });
    const aiAccountIds = accounts.filter((a) => a.role === AccountRole.AI).map((a) => a.id);
    const aiContacts = aiAccountIds.length
      ? await this.prisma.contact.findMany({
          where: { accountId: { in: aiAccountIds }, aiInstanceId: { not: null } },
          select: {
            accountId: true,
            aiInstance: { select: { kind: true } },
          },
        })
      : [];
    const aiKindByAccount = new Map(
      aiContacts.map((c) => [c.accountId!, c.aiInstance?.kind ?? "room"] as const),
    );
    const rank: Record<string, number> = {
      hotel_owner: 0,
      hotel_vp: 1,
      branch_admin: 2,
      front_desk: 3,
      staff: 4,
      ai: 5,
    };
    return {
      owner_login: loginName,
      accounts: accounts
        .slice()
        .sort((left, right) => (rank[left.role] ?? 9) - (rank[right.role] ?? 9))
        .map((account) => ({
          account_id: account.id,
          login_name: account.loginName,
          display_name: account.displayName,
          role: account.role,
          ai_kind:
            account.role === AccountRole.AI
              ? (aiKindByAccount.get(account.id) ?? "room")
              : null,
        })),
    };
  }

  async quickLogin(accountId: string | undefined, remoteAddress?: string): Promise<LoginResponse> {
    this.assertLocalQuickLogin(remoteAddress);
    if (!accountId?.trim()) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "缺少账号");
    }
    const account = await this.prisma.account.findUnique({ where: { id: accountId.trim() } });
    if (!account || !account.loginName || !account.passwordHash) {
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "账号不存在");
    }
    // 本机快速登录只给酒店侧账号用，平台账号任何情况下都不开这个口子
    if (isPlatformRole(account.role)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "平台账号不支持快速登录");
    }
    this.assertAccountActive(account);
    return this.issueLogin(account, this.purposeForRole(account.role));
  }

  async login(raw: unknown): Promise<LoginResponse> {
    const input = parseContract(loginRequestSchema, raw, "Invalid login request");
    // 入口隔离：不声明 client 的一律按酒店侧处理（默认安全），平台账号不会被酒店侧各端登录
    const client = input.client ?? "hotel";
    const account = await this.findAccountForLogin(input, client);
    if (isPlatformRole(account.role) !== (client === "platform")) {
      // 双保险：即使上面的查找被改坏，也不让账号从错误的入口登录
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Invalid credentials");
    }
    this.assertAccountActive(account);
    const purpose = input.purpose ?? this.purposeForRole(account.role);
    if (input.purpose) this.assertPurposeMatchesRole(input.purpose, account.role);
    return this.issueLogin(account, purpose);
  }

  async register(raw: unknown): Promise<LoginResponse> {
    const input = parseContract(registerRequestSchema, raw, "注册信息不完整");
    if (input.role && input.role !== AccountRole.HOTEL_OWNER) {
      throw new PersistenceError(
        ErrorReasonCode.FORBIDDEN,
        "注册只能创建酒店老板账号，酒店经理、AI 账号和服务员由酒店内部生成",
      );
    }

    const email = normalizeEmail(input.email);
    const phone = normalizePhone(input.phone_e164);
    const taken = await this.prisma.account.findFirst({
      where: {
        role: { in: [...OWNER_LOGIN_ROLES] },
        OR: [{ loginName: email }, { email }, { phoneE164: phone }],
      },
    });
    if (taken) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "该邮箱或手机号已被使用");
    }
    const emailCode = typeof input.email_code === "string" ? input.email_code.trim() : "";
    const phoneCode = typeof input.phone_code === "string" ? input.phone_code.trim() : "";
    if (emailCode) await this.verification.assertCode("email", email, "register", emailCode);
    if (phoneCode) await this.verification.assertCode("sms", phone, "register", phoneCode);
    if (emailCode) await this.verification.consume("email", email, "register", emailCode);
    if (phoneCode) await this.verification.consume("sms", phone, "register", phoneCode);

    const passwordHash = await this.passwords.hash(input.password);
    const displayName = input.display_name?.trim() || email;
    const hotelDisplayName = input.hotel_display_name?.trim() || "未命名酒店";
    let account;
    try {
      account = await this.createRegisteredOwner(
        email,
        phone,
        passwordHash,
        displayName,
        hotelDisplayName,
        Boolean(emailCode),
        Boolean(phoneCode),
      );
    } catch (err) {
      if (typeof err === "object" && err && "code" in err && (err as { code?: string }).code === "P2002") {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "该邮箱或手机号已被使用");
      }
      throw err;
    }

    return this.issueLogin(account, AuthPurpose.HOTEL_OWNER);
  }

  async loginOtp(raw: unknown): Promise<LoginResponse> {
    const input = parseContract(loginOtpRequestSchema, raw, "验证码登录信息不完整");
    if ((input.client ?? "hotel") !== "hotel") {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "平台账号请使用密码登录");
    }
    const phone = await this.verification.consume("sms", input.phone_e164, "login", input.code);
    const account = await this.prisma.account.findFirst({
      where: { phoneE164: phone, role: AccountRole.HOTEL_OWNER, phoneVerifiedAt: { not: null } },
    });
    if (!account) {
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "账号、验证码不正确");
    }
    this.assertAccountActive(account);
    return this.issueLogin(account, AuthPurpose.HOTEL_OWNER);
  }

  async recoverStart(raw: unknown) {
    const input = parseContract(recoverStartSchema, raw, "找回信息不完整");
    const target = input.channel === "email" ? normalizeEmail(input.target) : normalizePhone(input.target);
    const account = await this.prisma.account.findFirst({
      where:
        input.channel === "email"
          ? { email: target, role: AccountRole.HOTEL_OWNER, emailVerifiedAt: { not: null } }
          : { phoneE164: target, role: AccountRole.HOTEL_OWNER, phoneVerifiedAt: { not: null } },
    });
    // 无论账号是否存在都返回成功，避免被用来探测注册信息。
    if (account) {
      await this.verification.send({ channel: input.channel, target, purpose: "recover" });
    }
    return { ok: true };
  }

  async recoverConfirm(raw: unknown): Promise<LoginResponse> {
    const input = parseContract(recoverConfirmSchema, raw, "找回信息不完整");
    const target = await this.verification.consume(input.channel, input.target, "recover", input.code);
    const account = await this.prisma.account.findFirst({
      where:
        input.channel === "email"
          ? { email: target, role: AccountRole.HOTEL_OWNER, emailVerifiedAt: { not: null } }
          : { phoneE164: target, role: AccountRole.HOTEL_OWNER, phoneVerifiedAt: { not: null } },
    });
    if (!account) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "验证码无效或已过期");
    }
    const passwordHash = await this.passwords.hash(input.new_password);
    await this.prisma.account.update({
      where: { id: account.id },
      data: { passwordHash, sessionVersion: { increment: 1 } },
    });
    await this.prisma.authSession.updateMany({
      where: { accountId: account.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    const fresh = await this.prisma.account.findUniqueOrThrow({ where: { id: account.id } });
    return this.issueLogin(fresh, AuthPurpose.HOTEL_OWNER);
  }

  private async createRegisteredOwner(
    email: string,
    phone: string,
    passwordHash: string,
    displayName: string,
    hotelDisplayName: string,
    emailVerified: boolean,
    phoneVerified: boolean,
  ) {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const ownerOrg = await tx.hotelOwner.create({
            data: { displayName, status: AccountStatus.ACTIVE },
          });
          const hotel = await tx.hotel.create({
            data: {
              hotelOwnerId: ownerOrg.id,
              displayName: hotelDisplayName,
              publicHotelId: generatePublicHotelId(),
              status: AccountStatus.ACTIVE,
            },
          });
          await tx.hotelFinance.create({
            data: {
              hotelOwnerId: ownerOrg.id,
              hotelId: hotel.id,
              pointsBalance: 0,
              moneyBalanceCents: 0n,
            },
          });
          await tx.hotelBilling.create({
            data: {
              hotelOwnerId: ownerOrg.id,
              hotelId: hotel.id,
              plan: "subscription",
              includedTokens: 1_000_000,
              subscriptionFeeCents: 9900,
            },
          });
          const now = new Date();
          return tx.account.create({
            data: {
              hotelOwnerId: ownerOrg.id,
              hotelId: hotel.id,
              branchId: null,
              role: AccountRole.HOTEL_OWNER,
              displayName,
              loginName: email,
              email,
              emailVerifiedAt: emailVerified ? now : null,
              phoneE164: phone,
              phoneVerifiedAt: phoneVerified ? now : null,
              passwordHash,
              createdByAdminId: null,
              status: AccountStatus.ACTIVE,
              capabilities: ["view_points", "view_balance", "manage_accounts", "view_audit"],
            },
          });
        });
      } catch (err) {
        if (isPublicHotelIdConflict(err) && attempt < 7) continue;
        throw err;
      }
    }
    throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "暂时无法分配酒店 ID，请稍后重试");
  }

  private async issueLogin(account: Account, purpose: AuthPurpose): Promise<LoginResponse> {
    const capabilities = this.capabilitiesFor(purpose, account);
    const sessionId = this.tokens.newSessionId();
    const pair = this.tokens.buildTokenPair({
      accountId: account.id,
      hotelOwnerId: account.hotelOwnerId,
      hotelId: account.hotelId,
      branchId: account.branchId,
      role: account.role,
      purpose,
      sessionVersion: account.sessionVersion,
      capabilities,
      sessionId,
    });

    await this.prisma.authSession.create({
      data: {
        id: sessionId,
        accountId: account.id,
        purpose,
        refreshTokenHash: this.tokens.hashRefreshToken(pair.refresh_token),
        sessionVersion: account.sessionVersion,
        expiresAt: new Date(Date.now() + this.env.JWT_REFRESH_TTL_SECONDS * 1000),
      },
    });

    const managedBranchIds = await this.loadManagedBranchIds(account);
    return {
      tokens: pair,
      principal: this.toPrincipal(account, purpose, capabilities, managedBranchIds),
      account: this.accountPayload(account),
    };
  }

  private purposeForRole(role: string): AuthPurpose {
    switch (role) {
      case AccountRole.SYSTEM_ADMIN:
      case AccountRole.OPS_ADMIN:
      case AccountRole.SUB_OPS_ADMIN:
        return AuthPurpose.OPS;
      case AccountRole.HOTEL_OWNER:
        return AuthPurpose.HOTEL_OWNER;
      case AccountRole.HOTEL_VP:
        return AuthPurpose.HOTEL_VP;
      case AccountRole.BRANCH_ADMIN:
        return AuthPurpose.BRANCH_ADMIN;
      case AccountRole.STAFF:
        return AuthPurpose.STAFF;
      case AccountRole.FRONT_DESK:
        return AuthPurpose.FRONT_DESK;
      case AccountRole.AI:
        return AuthPurpose.AI;
      case AccountRole.GUEST:
        return AuthPurpose.GUEST;
      default:
        throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Invalid credentials");
    }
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

    const managedBranchIds = await this.loadManagedBranchIds(account);
    return {
      tokens: pair,
      principal: this.toPrincipal(account, payload.purpose, capabilities, managedBranchIds),
      account: this.accountPayload(account),
    };
  }

  async me(accountId: string): Promise<{ ui_locale: string | null }> {
    const account = await this.prisma.account.findUnique({
      where: { id: accountId },
      select: { uiLocale: true },
    });
    if (!account) {
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Account not found");
    }
    return { ui_locale: account.uiLocale };
  }

  async setUiLocale(accountId: string, raw: unknown): Promise<{ ui_locale: string }> {
    const locale = normalizeLocale(
      raw && typeof raw === "object" && "ui_locale" in raw
        ? (raw as { ui_locale?: unknown }).ui_locale
        : undefined,
    );
    if (!locale) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "不支持的界面语言");
    }
    await this.prisma.account.update({
      where: { id: accountId },
      data: { uiLocale: locale },
    });
    return { ui_locale: locale };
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

  async verifyPassword(accountId: string, raw: unknown): Promise<{ ok: true }> {
    const input = parseContract(verifyPasswordRequestSchema, raw, "Invalid verify password request");
    const account = await this.prisma.account.findUnique({ where: { id: accountId } });
    if (!account) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Account not found");
    }
    this.assertAccountActive(account);
    if (!account.passwordHash) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "当前账号没有登录密码，无法退出");
    }
    const matched = await this.passwords.verify(input.password, account.passwordHash);
    if (!matched) {
      // 不用 401，避免前端把「密码填错」当成登录过期去刷新 token
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "密码不正确");
    }
    return { ok: true };
  }

  async contacts(accountId: string) {
    const account = await this.requireOwnerAccount(accountId);
    return {
      email: account.email,
      email_verified: Boolean(account.emailVerifiedAt),
      phone_e164: account.phoneE164,
      phone_verified: Boolean(account.phoneVerifiedAt),
    };
  }

  async sendBindCode(accountId: string, raw: unknown) {
    const account = await this.requireOwnerAccount(accountId);
    const input = parseContract(bindSendSchema, raw, "绑定验证码请求不完整");
    const target = input.channel === "email" ? normalizeEmail(input.target) : normalizePhone(input.target);
    await this.assertContactAvailable(account.id, input.channel, target);
    await this.verification.send({ channel: input.channel, target, purpose: "bind" });
    return { ok: true, expires_in: 600 };
  }

  async bindEmail(accountId: string, raw: unknown) {
    const account = await this.requireOwnerAccount(accountId);
    const input = parseContract(bindEmailSchema, raw, "绑定邮箱信息不完整");
    const email = normalizeEmail(input.email);
    await this.assertContactAvailable(account.id, "email", email);
    await this.verification.consume("email", email, "bind", input.code);
    const now = new Date();
    const loginName = !account.loginName || account.loginName === account.email ? email : account.loginName;
    try {
      const updated = await this.prisma.account.update({
        where: { id: account.id },
        data: { email, emailVerifiedAt: now, loginName },
      });
      return this.contactsPayload(updated);
    } catch (err) {
      if (typeof err === "object" && err && "code" in err && (err as { code?: string }).code === "P2002") {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "该邮箱已被使用");
      }
      throw err;
    }
  }

  async bindPhone(accountId: string, raw: unknown) {
    const account = await this.requireOwnerAccount(accountId);
    const input = parseContract(bindPhoneSchema, raw, "绑定手机信息不完整");
    const phone = normalizePhone(input.phone_e164);
    await this.assertContactAvailable(account.id, "sms", phone);
    await this.verification.consume("sms", phone, "bind", input.code);
    try {
      const updated = await this.prisma.account.update({
        where: { id: account.id },
        data: { phoneE164: phone, phoneVerifiedAt: new Date() },
      });
      return this.contactsPayload(updated);
    } catch (err) {
      if (typeof err === "object" && err && "code" in err && (err as { code?: string }).code === "P2002") {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "该手机号已被使用");
      }
      throw err;
    }
  }

  private contactsPayload(account: {
    email: string | null;
    emailVerifiedAt: Date | null;
    phoneE164: string | null;
    phoneVerifiedAt: Date | null;
  }) {
    return {
      email: account.email,
      email_verified: Boolean(account.emailVerifiedAt),
      phone_e164: account.phoneE164,
      phone_verified: Boolean(account.phoneVerifiedAt),
    };
  }

  private async requireOwnerAccount(accountId: string) {
    const account = await this.prisma.account.findUnique({ where: { id: accountId } });
    if (!account) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Account not found");
    }
    this.assertAccountActive(account);
    if (account.role !== AccountRole.HOTEL_OWNER) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只有酒店老板可以绑定手机和邮箱");
    }
    return account;
  }

  private async assertContactAvailable(accountId: string, channel: "email" | "sms", target: string) {
    const taken = await this.prisma.account.findFirst({
      where: {
        id: { not: accountId },
        ...(channel === "email" ? { OR: [{ email: target }, { loginName: target }] } : { phoneE164: target }),
      },
    });
    if (taken) {
      throw new PersistenceError(
        ErrorReasonCode.VALIDATION_FAILED,
        channel === "email" ? "该邮箱已被使用" : "该手机号已被使用",
      );
    }
  }

  async changePassword(accountId: string, raw: unknown): Promise<{ ok: true }> {
    const input = parseContract(changePasswordRequestSchema, raw, "Invalid change password request");
    const account = await this.prisma.account.findUnique({ where: { id: accountId } });
    if (!account) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Account not found");
    }
    this.assertAccountActive(account);
    if (!account.passwordHash || !account.loginName) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "当前账号没有登录密码，无法修改");
    }
    const matched = await this.passwords.verify(input.current_password, account.passwordHash);
    if (!matched) {
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "当前密码不正确");
    }
    if (input.current_password === input.new_password) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "新密码不能与当前密码相同");
    }
    const passwordHash = await this.passwords.hash(input.new_password);
    await this.prisma.account.update({
      where: { id: accountId },
      data: { passwordHash },
    });

    // Kick other devices; keep current refresh session if provided.
    if (input.refresh_token) {
      const keepHash = this.tokens.hashRefreshToken(input.refresh_token);
      await this.prisma.authSession.updateMany({
        where: {
          accountId,
          revokedAt: null,
          NOT: { refreshTokenHash: keepHash },
        },
        data: { revokedAt: new Date() },
      });
    } else {
      await this.prisma.authSession.updateMany({
        where: { accountId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    return { ok: true };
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

  private accessAccountCache = new Map<
    string,
    { at: number; sessionVersion: number; active: boolean }
  >();

  async resolveAccessToken(authorizationHeader?: string): Promise<AuthPrincipal> {
    if (!authorizationHeader?.startsWith("Bearer ")) {
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Missing bearer token");
    }
    const token = authorizationHeader.slice("Bearer ".length).trim();
    const payload = this.tokens.verifyAccess(token);
    const cached = this.accessAccountCache.get(payload.account_id);
    let sessionVersion: number;
    if (cached && Date.now() - cached.at < 2_000) {
      if (!cached.active) {
        throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Account not found");
      }
      sessionVersion = cached.sessionVersion;
    } else {
      const account = await this.prisma.account.findUnique({ where: { id: payload.account_id } });
      if (!account) {
        this.accessAccountCache.set(payload.account_id, {
          at: Date.now(),
          sessionVersion: -1,
          active: false,
        });
        throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Account not found");
      }
      this.assertAccountActive(account);
      sessionVersion = account.sessionVersion;
      this.accessAccountCache.set(payload.account_id, {
        at: Date.now(),
        sessionVersion,
        active: true,
      });
    }
    if (sessionVersion !== payload.session_version) {
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Session has been revoked");
    }
    const managedBranchIds =
      payload.role === AccountRole.HOTEL_VP
        ? await this.loadManagedBranchIds({ id: payload.account_id, role: payload.role })
        : [];
    return {
      account_id: payload.account_id,
      hotel_owner_id: payload.hotel_owner_id,
      hotel_id: payload.hotel_id,
      branch_id: payload.branch_id,
      role: payload.role as AuthPrincipal["role"],
      purpose: payload.purpose,
      session_version: payload.session_version,
      capabilities: payload.capabilities,
      managed_branch_ids: managedBranchIds,
    };
  }

  private async findAccountForLogin(
    input: LoginRequest,
    client: "hotel" | "platform",
  ): Promise<Account> {
    const loginName = input.login_name.trim();

    // 平台工作台：只在平台账号里找（忽略 hotel_id），酒店账号不可能从这里登录
    if (client === "platform") {
      const platform = await this.matchPlatformLogin(loginName, input.password);
      if (platform) return platform;
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Invalid credentials");
    }

    const publicHotelId = input.hotel_id ? normalizePublicHotelId(input.hotel_id) : "";

    if (publicHotelId) {
      const hotel = await this.prisma.hotel.findUnique({ where: { publicHotelId } });
      if (hotel) {
        const scoped = await this.prisma.account.findFirst({
          where: { loginName, hotelId: hotel.id },
        });
        if (scoped && HOTEL_ID_LOGIN_ROLES.has(scoped.role) && scoped.passwordHash) {
          const ok = await this.passwords.verify(input.password, scoped.passwordHash);
          if (ok) return scoped;
        }
      }
      const owner = await this.matchOwnerLogin(loginName, input.password);
      if (owner) return owner;
      throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "账号、密码或酒店 ID 不正确");
    }

    const owner = await this.matchOwnerLogin(loginName, input.password);
    if (owner) return owner;

    const subordinates = await this.prisma.account.findMany({
      where: { loginName, role: { in: [...HOTEL_ID_LOGIN_ROLES] } },
    });
    for (const account of subordinates) {
      if (!account.passwordHash) continue;
      const ok = await this.passwords.verify(input.password, account.passwordHash);
      if (ok) {
        throw new PersistenceError(
          ErrorReasonCode.VALIDATION_FAILED,
          "酒店经理、AI 账号和服务员登录时需要填写酒店 ID",
        );
      }
    }

    throw new PersistenceError(ErrorReasonCode.UNAUTHENTICATED, "Invalid credentials");
  }

  private async matchPlatformLogin(loginName: string, password: string): Promise<Account | null> {
    const candidates = await this.prisma.account.findMany({
      where: { loginName, role: { in: [...PLATFORM_LOGIN_ROLES] } },
    });
    for (const account of candidates) {
      if (!account.passwordHash) continue;
      const ok = await this.passwords.verify(password, account.passwordHash);
      if (ok) return account;
    }
    return null;
  }

  /** 酒店侧「无酒店 ID」登录：只匹配酒店老板（不含平台账号，也不含需要酒店 ID 的下级角色） */
  private async matchOwnerLogin(loginName: string, password: string): Promise<Account | null> {
    const candidates = await this.prisma.account.findMany({
      where: {
        OR: [{ loginName }, { email: loginName.toLowerCase() }, { phoneE164: loginName }],
        role: { notIn: [...HOTEL_ID_LOGIN_ROLES, ...PLATFORM_LOGIN_ROLES] },
      },
    });
    for (const account of candidates) {
      if (!account.passwordHash) continue;
      const ok = await this.passwords.verify(password, account.passwordHash);
      if (ok) return account;
    }
    return null;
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
      [AuthPurpose.HOTEL_VP]: [AccountRole.HOTEL_VP],
      [AuthPurpose.BRANCH_ADMIN]: [AccountRole.BRANCH_ADMIN],
      [AuthPurpose.STAFF]: [AccountRole.STAFF],
      [AuthPurpose.FRONT_DESK]: [AccountRole.FRONT_DESK],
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
    if (
      purpose === AuthPurpose.STAFF ||
      purpose === AuthPurpose.FRONT_DESK ||
      account.role === AccountRole.STAFF ||
      account.role === AccountRole.FRONT_DESK
    ) {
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
    if (purpose === AuthPurpose.HOTEL_VP || account.role === AccountRole.HOTEL_VP) {
      for (const cap of [SensitiveCapability.MANAGE_ACCOUNTS, SensitiveCapability.VIEW_AUDIT]) {
        if (!base.includes(cap)) base.push(cap);
      }
    }
    return base;
  }

  private async loadManagedBranchIds(account: { id: string; role: string }): Promise<string[]> {
    if (account.role !== AccountRole.HOTEL_VP) return [];
    const rows = await this.prisma.hotelBranch.findMany({
      where: { managedByAccountId: account.id, status: AccountStatus.ACTIVE },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  private accountPayload(account: Account): LoginResponse["account"] {
    return {
      id: account.id,
      display_name: account.displayName,
      role: account.role as LoginResponse["account"]["role"],
      status: account.status,
      ui_locale: account.uiLocale,
    };
  }

  async touchPresence(accountId: string) {
    await this.prisma.account.updateMany({
      where: { id: accountId, status: AccountStatus.ACTIVE },
      data: { lastSeenAt: new Date() },
    });
    return { ok: true };
  }

  private toPrincipal(
    account: Account,
    purpose: AuthPurpose,
    capabilities: string[],
    managedBranchIds: string[] = [],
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
      managed_branch_ids: managedBranchIds,
    };
  }
}
