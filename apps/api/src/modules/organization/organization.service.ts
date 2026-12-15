import { Injectable, type OnModuleInit } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, AccountStatus, AiKind, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AccessPolicyService } from "../access-control/access-policy.service";
import { AuditActions, AuditService } from "../audit/audit.service";
import { AuthService } from "../auth/auth.service";
import { normalizePublicHotelId } from "../auth/auth.service";
import { PasswordService } from "../auth/password.service";
import { PrismaService } from "../../prisma/prisma.service";
import { ensurePublicHotelId, generatePublicHotelId, isPublicHotelIdConflict } from "./public-hotel-id";

@Injectable()
export class OrganizationService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: AccessPolicyService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly passwords: PasswordService,
  ) {}

  async onModuleInit(): Promise<void> {
    const missing = await this.prisma.hotel.findMany({
      where: { publicHotelId: null },
      select: { id: true },
    });
    for (const hotel of missing) {
      await ensurePublicHotelId(this.prisma, hotel.id);
    }
  }

  private readonly platformRoles = new Set<string>([
    AccountRole.SYSTEM_ADMIN,
    AccountRole.OPS_ADMIN,
    AccountRole.SUB_OPS_ADMIN,
  ]);

  private readonly ownerLoginRoles = [
    AccountRole.HOTEL_OWNER,
    AccountRole.SYSTEM_ADMIN,
    AccountRole.OPS_ADMIN,
    AccountRole.SUB_OPS_ADMIN,
  ];

  async listPlatformAccounts(actor: AuthPrincipal) {
    this.assertPlatformStaff(actor);
    const where: {
      role: { in: string[] };
      createdByAdminId?: string;
      status?: { not: string };
    } = {
      role: { in: [...this.platformRoles] },
      status: { not: "deleted" },
    };

    if (actor.role === AccountRole.OPS_ADMIN) {
      // Self + sub-ops created by this ops admin.
      const rows = await this.prisma.account.findMany({
        where: {
          status: { not: "deleted" },
          OR: [
            { id: actor.account_id },
            {
              role: AccountRole.SUB_OPS_ADMIN,
              createdByAdminId: actor.account_id,
            },
          ],
        },
        orderBy: [{ role: "asc" }, { createdAt: "desc" }],
        take: 200,
      });
      return {
        items: rows.map((row) => ({
          ...this.accountDto(row),
          login_name: row.loginName,
          can_reset_password: this.canResetPlatformPassword(actor, row),
          can_reset_login: this.canResetPlatformLogin(actor, row),
          can_delete: this.canDeletePlatformAccount(actor, row),
        })),
      };
    }
    if (actor.role === AccountRole.SUB_OPS_ADMIN) {
      where.role = { in: [AccountRole.SUB_OPS_ADMIN] };
      where.createdByAdminId = actor.account_id;
    }

    const rows = await this.prisma.account.findMany({
      where,
      orderBy: [{ role: "asc" }, { createdAt: "desc" }],
      take: 200,
    });

    return {
      items: rows.map((row) => ({
        ...this.accountDto(row),
        login_name: row.loginName,
        can_reset_password: this.canResetPlatformPassword(actor, row),
        can_reset_login: this.canResetPlatformLogin(actor, row),
        can_delete: this.canDeletePlatformAccount(actor, row),
      })),
    };
  }

  async listHotelAccounts(actor: AuthPrincipal) {
    this.assertPlatformStaff(actor);
    const hotelRoles = [
      AccountRole.HOTEL_OWNER,
      AccountRole.BRANCH_ADMIN,
      AccountRole.STAFF,
      AccountRole.FRONT_DESK,
      AccountRole.AI,
    ];
    const rows = await this.prisma.account.findMany({
      where: {
        role: { in: hotelRoles },
        status: { not: "deleted" },
      },
      orderBy: [{ hotelOwnerId: "asc" }, { role: "asc" }, { createdAt: "desc" }],
      take: 500,
      include: {
        hotel: { select: { displayName: true, publicHotelId: true } },
        branch: { select: { displayName: true } },
        hotelOwner: { select: { displayName: true } },
      },
    });
    return {
      items: rows.map((row) => ({
        ...this.accountDto(row),
        login_name: row.loginName,
        hotel_display_name: row.hotel?.displayName ?? null,
        public_hotel_id: row.hotel?.publicHotelId ?? null,
        branch_display_name: row.branch?.displayName ?? null,
        owner_org_display_name: row.hotelOwner?.displayName ?? null,
        can_reset_password: this.canPlatformManageHotelAccount(actor, row),
        can_delete: this.canPlatformManageHotelAccount(actor, row),
        cascade_delete:
          row.role === AccountRole.BRANCH_ADMIN || row.role === AccountRole.HOTEL_OWNER,
      })),
    };
  }

  async createPlatformAccount(
    actor: AuthPrincipal,
    input: {
      display_name: string;
      login_name: string;
      password: string;
      role: string;
    },
  ) {
    this.assertPlatformStaff(actor);
    const role = input.role.trim();
    if (actor.role === AccountRole.SYSTEM_ADMIN) {
      if (role !== AccountRole.OPS_ADMIN && role !== AccountRole.SUB_OPS_ADMIN) {
        throw new PersistenceError(
          ErrorReasonCode.FORBIDDEN,
          "系统管理员只能创建运营管理员或子运营管理员",
        );
      }
    } else if (actor.role === AccountRole.OPS_ADMIN) {
      if (role !== AccountRole.SUB_OPS_ADMIN) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "运营管理员只能创建子运营管理员");
      }
    } else {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "子运营管理员不能创建平台账号");
    }

    if (!actor.hotel_owner_id) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "当前账号缺少组织归属，无法创建");
    }
    const displayName = input.display_name.trim();
    const loginName = input.login_name.trim();
    if (!displayName) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请填写姓名");
    }
    if (!loginName) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请填写登录账号");
    }
    if (!input.password || input.password.length < 6) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "初始密码至少 6 位");
    }

    const duplicate = await this.prisma.account.findFirst({
      where: { loginName, role: { in: this.ownerLoginRoles } },
    });
    if (duplicate) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "登录名已被使用");
    }

    const passwordHash = await this.passwords.hash(input.password);
    const account = await this.prisma.account.create({
      data: {
        hotelOwnerId: actor.hotel_owner_id,
        hotelId: null,
        branchId: null,
        role,
        displayName,
        loginName,
        passwordHash,
        createdByAdminId: actor.account_id,
        status: AccountStatus.ACTIVE,
        capabilities: [],
      },
    });

    await this.audit.append({
      actor,
      hotelOwnerId: account.hotelOwnerId,
      action: AuditActions.ACCOUNT_GRANT,
      targetType: "Account",
      targetId: account.id,
      afterSummary: {
        purpose: "platform.account.create",
        role: account.role,
        login_name: loginName,
        created_by_admin_id: account.createdByAdminId,
      },
    });

    return {
      ...this.accountDto(account),
      login_name: account.loginName,
    };
  }

  async resetPlatformAccountPassword(actor: AuthPrincipal, id: string, password: string) {
    const account = await this.requirePlatformTarget(id);
    if (!this.canResetPlatformPassword(actor, account)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "无权重置该账号密码");
    }
    if (!password || password.length < 6) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "新密码至少 6 位");
    }
    const passwordHash = await this.passwords.hash(password);
    const updated = await this.prisma.account.update({
      where: { id },
      data: { passwordHash },
    });
    await this.auth.revokeAllSessions(id);
    await this.audit.append({
      actor,
      hotelOwnerId: account.hotelOwnerId,
      action: AuditActions.ACCOUNT_GRANT,
      targetType: "Account",
      targetId: id,
      afterSummary: { purpose: "platform.account.reset_password", role: account.role },
    });
    return {
      ...this.accountDto(updated),
      login_name: updated.loginName,
    };
  }

  async resetPlatformAccountLogin(actor: AuthPrincipal, id: string, loginNameRaw: string) {
    const account = await this.requirePlatformTarget(id);
    if (!this.canResetPlatformLogin(actor, account)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "无权重置该登录账号");
    }
    const loginName = loginNameRaw.trim();
    if (!loginName) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请填写新的登录账号");
    }
    const duplicate = await this.prisma.account.findFirst({
      where: {
        loginName,
        role: { in: this.ownerLoginRoles },
        NOT: { id },
      },
    });
    if (duplicate) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "登录名已被使用");
    }
    const updated = await this.prisma.account.update({
      where: { id },
      data: { loginName },
    });
    await this.auth.revokeAllSessions(id);
    await this.audit.append({
      actor,
      hotelOwnerId: account.hotelOwnerId,
      action: AuditActions.ACCOUNT_GRANT,
      targetType: "Account",
      targetId: id,
      beforeSummary: { login_name: account.loginName },
      afterSummary: { purpose: "platform.account.reset_login", login_name: loginName },
    });
    return {
      ...this.accountDto(updated),
      login_name: updated.loginName,
    };
  }

  async deletePlatformAccount(actor: AuthPrincipal, id: string) {
    const account = await this.requirePlatformTarget(id);
    if (!this.canDeletePlatformAccount(actor, account)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "无权删除该账号");
    }
    if (account.id === actor.account_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "不能删除自己的账号");
    }
    const updated = await this.prisma.account.update({
      where: { id },
      data: {
        status: "deleted",
        loginName: `${account.loginName ?? "gone"}__deleted__${Date.now()}`,
      },
    });
    await this.auth.revokeAllSessions(id);
    await this.audit.append({
      actor,
      hotelOwnerId: account.hotelOwnerId,
      action: AuditActions.ACCOUNT_GRANT,
      targetType: "Account",
      targetId: id,
      beforeSummary: { status: account.status, login_name: account.loginName },
      afterSummary: { purpose: "platform.account.delete", status: "deleted" },
    });
    return this.accountDto(updated);
  }

  private assertPlatformStaff(actor: AuthPrincipal) {
    if (!this.policies.isPlatformAdmin(actor)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "仅平台工作人员可管理平台账号");
    }
  }

  private async requirePlatformTarget(id: string) {
    const account = await this.prisma.account.findUnique({ where: { id } });
    if (!account || !this.platformRoles.has(account.role) || account.status === "deleted") {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "平台账号不存在");
    }
    return account;
  }

  private canResetPlatformPassword(
    actor: AuthPrincipal,
    target: { id: string; role: string; createdByAdminId: string | null },
  ) {
    if (actor.role === AccountRole.SYSTEM_ADMIN) {
      return target.role === AccountRole.OPS_ADMIN || target.role === AccountRole.SUB_OPS_ADMIN;
    }
    if (actor.role === AccountRole.OPS_ADMIN) {
      return (
        target.role === AccountRole.SUB_OPS_ADMIN && target.createdByAdminId === actor.account_id
      );
    }
    return false;
  }

  private canResetPlatformLogin(
    actor: AuthPrincipal,
    target: { id: string; role: string; createdByAdminId: string | null },
  ) {
    return actor.role === AccountRole.SYSTEM_ADMIN && target.role === AccountRole.OPS_ADMIN;
  }

  private canDeletePlatformAccount(
    actor: AuthPrincipal,
    target: { id: string; role: string; createdByAdminId: string | null },
  ) {
    if (actor.role === AccountRole.SYSTEM_ADMIN) {
      return target.role === AccountRole.OPS_ADMIN || target.role === AccountRole.SUB_OPS_ADMIN;
    }
    if (actor.role === AccountRole.OPS_ADMIN) {
      return (
        target.role === AccountRole.SUB_OPS_ADMIN && target.createdByAdminId === actor.account_id
      );
    }
    return false;
  }

  async createHotelOwner(actor: AuthPrincipal, input: {
    display_name: string;
    login_name: string;
    password: string;
    hotel_display_name: string;
  }) {
    if (!this.policies.isPlatformAdmin(actor)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Only ops can create hotel owners");
    }
    if (actor.role === AccountRole.SUB_OPS_ADMIN) {
      // sub_ops can create owners but not other sub_ops — already separate path
    }

    const passwordHash = await this.passwords.hash(input.password);
    let created;
    try {
      created = await this.createHotelOwnerRecords(input, passwordHash);
    } catch (err) {
      if (typeof err === "object" && err && "code" in err && (err as { code?: string }).code === "P2002") {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "登录名已被使用");
      }
      throw err;
    }

    await this.audit.append({
      actor,
      hotelOwnerId: created.ownerOrg.id,
      hotelId: created.hotel.id,
      action: AuditActions.ACCOUNT_GRANT,
      targetType: "Account",
      targetId: created.account.id,
      afterSummary: { role: AccountRole.HOTEL_OWNER, login_name: input.login_name },
    });

    return this.accountDto(created.account);
  }

  private async createHotelOwnerRecords(
    input: {
      display_name: string;
      login_name: string;
      password: string;
      hotel_display_name: string;
    },
    passwordHash: string,
  ) {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const ownerOrg = await tx.hotelOwner.create({
            data: { displayName: input.display_name, status: AccountStatus.ACTIVE },
          });
          const hotel = await tx.hotel.create({
            data: {
              hotelOwnerId: ownerOrg.id,
              displayName: input.hotel_display_name,
              publicHotelId: generatePublicHotelId(),
              status: AccountStatus.ACTIVE,
            },
          });
          const account = await tx.account.create({
            data: {
              hotelOwnerId: ownerOrg.id,
              hotelId: hotel.id,
              branchId: null,
              role: AccountRole.HOTEL_OWNER,
              displayName: input.display_name,
              loginName: input.login_name,
              passwordHash,
              createdByAdminId: null,
              status: AccountStatus.ACTIVE,
              capabilities: ["view_points", "view_balance", "manage_accounts", "view_audit"],
            },
          });
          return { ownerOrg, hotel, account };
        });
      } catch (err) {
        if (isPublicHotelIdConflict(err) && attempt < 7) continue;
        throw err;
      }
    }
    throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "暂时无法分配酒店 ID，请稍后重试");
  }

  async listHotelProfile(actor: AuthPrincipal) {
    if (actor.role !== AccountRole.HOTEL_OWNER || !actor.hotel_owner_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只有酒店老板可以查看酒店 ID");
    }
    const hotels = await this.prisma.hotel.findMany({
      where: { hotelOwnerId: actor.hotel_owner_id },
      orderBy: { createdAt: "asc" },
    });
    const items = [];
    for (const hotel of hotels) {
      const publicHotelId = hotel.publicHotelId ?? (await ensurePublicHotelId(this.prisma, hotel.id));
      items.push({
        hotel_id: hotel.id,
        display_name: hotel.displayName,
        public_hotel_id: publicHotelId,
      });
    }
    const account = await this.prisma.account.findUnique({ where: { id: actor.account_id } });
    return {
      owner_display_name: account?.displayName ?? "",
      items,
    };
  }

  async updateHotelProfile(
    actor: AuthPrincipal,
    input: {
      hotel_id?: string;
      public_hotel_id?: string;
      display_name?: string;
      hotel_display_name?: string;
    },
  ) {
    if (actor.role !== AccountRole.HOTEL_OWNER || !actor.hotel_owner_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只有酒店老板可以修改账号设置");
    }
    const hotelId = input.hotel_id || actor.hotel_id;
    if (!hotelId) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "当前账号没有可设置的酒店");
    }
    const hotel = await this.prisma.hotel.findUnique({ where: { id: hotelId } });
    if (!hotel || hotel.hotelOwnerId !== actor.hotel_owner_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能设置本酒店的账号资料");
    }

    const nextName = input.display_name?.trim();
    if (nextName !== undefined && nextName.length > 64) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "老板姓名不能超过 64 个字符");
    }
    const nextHotelName = input.hotel_display_name?.trim();
    if (nextHotelName !== undefined && nextHotelName.length > 64) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "酒店名称不能超过 64 个字符");
    }

    const assignedId = hotel.publicHotelId ?? (await ensurePublicHotelId(this.prisma, hotel.id));
    if (input.public_hotel_id !== undefined) {
      const requestedId = normalizePublicHotelId(input.public_hotel_id);
      if (requestedId && requestedId !== assignedId) {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "酒店 ID 由系统分配，生成后不能修改");
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (nextName) {
        await tx.account.update({
          where: { id: actor.account_id },
          data: { displayName: nextName },
        });
        await tx.hotelOwner.update({
          where: { id: actor.hotel_owner_id ?? hotel.hotelOwnerId },
          data: { displayName: nextName },
        });
      }
      return tx.hotel.update({
        where: { id: hotel.id },
        data: {
          ...(nextHotelName ? { displayName: nextHotelName } : {}),
        },
      });
    });

    const account = await this.prisma.account.findUnique({ where: { id: actor.account_id } });
    await this.audit.append({
      actor,
      hotelOwnerId: hotel.hotelOwnerId,
      hotelId: hotel.id,
      action: AuditActions.ACCOUNT_GRANT,
      targetType: "Hotel",
      targetId: hotel.id,
      beforeSummary: {
        public_hotel_id: hotel.publicHotelId,
        display_name: hotel.displayName,
      },
      afterSummary: {
        public_hotel_id: updated.publicHotelId,
        display_name: updated.displayName,
        owner_display_name: account?.displayName ?? null,
      },
    });
    return {
      hotel_id: updated.id,
      display_name: updated.displayName,
      public_hotel_id: updated.publicHotelId,
      owner_display_name: account?.displayName ?? "",
    };
  }

  async createBranch(actor: AuthPrincipal, input: {
    hotel_id: string;
    display_name: string;
  }) {
    const hotel = await this.prisma.hotel.findUnique({ where: { id: input.hotel_id } });
    if (!hotel) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Hotel not found");
    if (
      actor.role !== AccountRole.HOTEL_OWNER ||
      actor.hotel_owner_id !== hotel.hotelOwnerId
    ) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Only hotel owner can create branches");
    }

    const branch = await this.prisma.hotelBranch.create({
      data: {
        hotelOwnerId: hotel.hotelOwnerId,
        hotelId: hotel.id,
        displayName: input.display_name,
        status: AccountStatus.ACTIVE,
      },
    });

    await this.audit.append({
      actor,
      hotelOwnerId: hotel.hotelOwnerId,
      hotelId: hotel.id,
      branchId: branch.id,
      action: AuditActions.ACCOUNT_GRANT,
      targetType: "HotelBranch",
      targetId: branch.id,
      afterSummary: { display_name: branch.displayName },
    });

    return {
      id: branch.id,
      display_name: branch.displayName,
      hotel_owner_id: branch.hotelOwnerId,
      hotel_id: branch.hotelId,
      branch_id: branch.id,
      status: branch.status,
      created_at: branch.createdAt.toISOString(),
      updated_at: branch.updatedAt.toISOString(),
    };
  }

  async createAccount(actor: AuthPrincipal, input: {
    display_name: string;
    login_name: string;
    password: string;
    role: string;
    hotel_id: string;
    branch_id?: string | null;
    branch_display_name?: string;
    department_id?: string | null;
    /** 仅 AI 账号：对客 TTS 音色 speaker id */
    voice_speaker?: string | null;
    /** 仅 AI 账号：room | front_desk | broadcast */
    ai_kind?: string | null;
  }) {
    if (actor.role === AccountRole.STAFF || actor.role === AccountRole.FRONT_DESK) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Staff cannot create accounts");
    }

    const branchSubordinateRoles = new Set<string>([
      AccountRole.STAFF,
      AccountRole.FRONT_DESK,
      AccountRole.AI,
    ]);
    const actingAsBranchManager =
      actor.role === AccountRole.BRANCH_ADMIN ||
      (actor.role === AccountRole.HOTEL_OWNER && Boolean(input.branch_id));

    const target = {
      id: "new",
      hotel_owner_id: actor.hotel_owner_id ?? "",
      hotel_id: input.hotel_id,
      branch_id: input.branch_id ?? null,
      role: input.role,
      created_by_admin_id:
        actor.role === AccountRole.BRANCH_ADMIN ? actor.account_id : null,
    };

    // Pre-check with intended ownership fields
    if (actor.role === AccountRole.HOTEL_OWNER && !actingAsBranchManager) {
      if (input.role !== AccountRole.BRANCH_ADMIN) {
        throw new PersistenceError(
          ErrorReasonCode.FORBIDDEN,
          "老板全局模式只能生成分店经理；切到分店后可生成本店下级",
        );
      }
      if (!input.branch_id && !input.branch_display_name?.trim()) {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请填写该经理所代表的分店酒店名称");
      }
    } else if (actingAsBranchManager) {
      if (!branchSubordinateRoles.has(input.role)) {
        throw new PersistenceError(
          ErrorReasonCode.FORBIDDEN,
          "本店只能生成服务员、前台和 AI 账号",
        );
      }
      if (!input.branch_id) {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "branch_id required");
      }
      if (actor.role === AccountRole.BRANCH_ADMIN && input.branch_id !== actor.branch_id) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cannot create outside own branch");
      }
      if (actor.role === AccountRole.BRANCH_ADMIN) {
        const decision = this.policies.canManageAccount(actor, {
          ...target,
          created_by_admin_id: actor.account_id,
        });
        if (!decision.allowed) {
          throw new PersistenceError(ErrorReasonCode.FORBIDDEN, decision.reason);
        }
      }
    } else if (!this.policies.isPlatformAdmin(actor)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cannot create accounts");
    }

    const hotel = await this.prisma.hotel.findUnique({ where: { id: input.hotel_id } });
    if (!hotel) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Hotel not found");
    if (actor.role === AccountRole.HOTEL_OWNER && hotel.hotelOwnerId !== actor.hotel_owner_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能在本酒店生成账号");
    }
    if (actor.role === AccountRole.BRANCH_ADMIN && hotel.id !== actor.hotel_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能在本酒店生成账号");
    }
    if (input.branch_id) {
      const branch = await this.prisma.hotelBranch.findUnique({ where: { id: input.branch_id } });
      if (!branch || branch.hotelId !== hotel.id) {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "分店不属于该酒店");
      }
    }
    const loginName = input.login_name.trim();
    if (!loginName) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请填写登录账号");
    }
    if (!input.display_name.trim()) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请填写姓名");
    }
    if (!input.password || input.password.length < 6) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "初始密码至少 6 位");
    }
    const duplicate = await this.prisma.account.findFirst({
      where: { hotelId: hotel.id, loginName },
    });
    if (duplicate) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "该酒店内登录名已被使用");
    }

    const passwordHash = await this.passwords.hash(input.password);
    const createsOwnBranch =
      actor.role === AccountRole.HOTEL_OWNER &&
      input.role === AccountRole.BRANCH_ADMIN &&
      !input.branch_id;
    const branchName = input.branch_display_name?.trim() ?? "";
    if (createsOwnBranch && (branchName.length < 1 || branchName.length > 64)) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "分店酒店名称需为 1 到 64 个字符");
    }

    let resolvedAiKind: string | null = null;
    if (input.role === AccountRole.AI) {
      const kind = (input.ai_kind?.trim() || AiKind.ROOM) as string;
      if (![AiKind.ROOM, AiKind.FRONT_DESK, AiKind.BROADCAST].includes(kind as typeof AiKind.ROOM)) {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "无效的 AI 类型");
      }
      resolvedAiKind = kind;
    }

    // 老板在分店模式下建下级：尽量挂到该店经理名下，便于经理通讯录可见
    let createdByAdminId: string | null =
      actor.role === AccountRole.BRANCH_ADMIN ? actor.account_id : null;
    if (actor.role === AccountRole.HOTEL_OWNER && actingAsBranchManager && input.branch_id) {
      const manager = await this.prisma.account.findFirst({
        where: {
          hotelId: hotel.id,
          branchId: input.branch_id,
          role: AccountRole.BRANCH_ADMIN,
          status: AccountStatus.ACTIVE,
        },
        orderBy: { createdAt: "asc" },
        select: { id: true },
      });
      createdByAdminId = manager?.id ?? actor.account_id;
    }

    const account = await this.prisma.$transaction(async (tx) => {
      let branchId = input.branch_id ?? null;
      if (createsOwnBranch) {
        const branch = await tx.hotelBranch.create({
          data: {
            hotelOwnerId: hotel.hotelOwnerId,
            hotelId: hotel.id,
            displayName: branchName,
            status: AccountStatus.ACTIVE,
          },
        });
        branchId = branch.id;
      }
      return tx.account.create({
        data: {
          hotelOwnerId: hotel.hotelOwnerId,
          hotelId: hotel.id,
          branchId,
          role: input.role,
          displayName: input.display_name.trim(),
          loginName,
          passwordHash,
          createdByAdminId,
          departmentId: input.department_id ?? null,
          status: AccountStatus.ACTIVE,
          capabilities: [],
        },
      });
    });

    if (
      account.hotelId &&
      account.branchId &&
      (account.role === AccountRole.STAFF ||
        account.role === AccountRole.FRONT_DESK ||
        account.role === AccountRole.AI)
    ) {
      let aiInstanceId: string | null = null;
      if (account.role === AccountRole.AI) {
        const speaker = input.voice_speaker?.trim() || null;
        const kind = resolvedAiKind ?? AiKind.ROOM;
        const ai = await this.prisma.aIInstance.create({
          data: {
            hotelOwnerId: account.hotelOwnerId,
            hotelId: account.hotelId,
            branchId: account.branchId,
            displayName: account.displayName,
            role: AccountRole.AI,
            kind,
            // 前台/播报默认开放；客房 AI 需显式「下达开放」
            serviceOpen: kind === AiKind.ROOM ? false : true,
            createdByAdminId: createdByAdminId ?? actor.account_id,
            voiceSpeaker: speaker,
            status: AccountStatus.ACTIVE,
          },
        });
        aiInstanceId = ai.id;
      }
      await this.prisma.contact.create({
        data: {
          hotelOwnerId: account.hotelOwnerId,
          hotelId: account.hotelId,
          branchId: account.branchId,
          displayName: account.displayName,
          accountId: account.id,
          aiInstanceId,
          role: account.role,
          createdByAdminId: account.createdByAdminId,
        },
      });
    }

    await this.audit.append({
      actor,
      hotelOwnerId: account.hotelOwnerId,
      hotelId: account.hotelId,
      branchId: account.branchId,
      action: AuditActions.ACCOUNT_GRANT,
      targetType: "Account",
      targetId: account.id,
      afterSummary: {
        role: account.role,
        created_by_admin_id: account.createdByAdminId,
        branch_id: account.branchId,
      },
    });

    return this.accountDto(account);
  }

  async listAccounts(actor: AuthPrincipal, query: {
    hotel_id?: string;
    branch_id?: string;
    role?: string;
  }) {
    if (actor.role === AccountRole.STAFF) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Staff cannot list managed accounts");
    }

    const where: {
      hotelOwnerId?: string;
      hotelId?: string | null;
      branchId?: string | null;
      createdByAdminId?: string | null;
      role?: string | { in: string[] };
    } = {};

    if (this.policies.isPlatformAdmin(actor)) {
      if (query.hotel_id) where.hotelId = query.hotel_id;
      if (query.branch_id) where.branchId = query.branch_id;
    } else if (actor.role === AccountRole.HOTEL_OWNER) {
      where.hotelOwnerId = actor.hotel_owner_id ?? undefined;
      if (query.hotel_id) where.hotelId = query.hotel_id;
      if (query.branch_id) where.branchId = query.branch_id;
      where.role = query.role
        ? query.role
        : {
            in: [
              AccountRole.HOTEL_OWNER,
              AccountRole.BRANCH_ADMIN,
              AccountRole.STAFF,
              AccountRole.FRONT_DESK,
              AccountRole.AI,
            ],
          };
    } else if (actor.role === AccountRole.BRANCH_ADMIN) {
      // Dual filter: own branch AND created_by_admin_id = self
      where.branchId = actor.branch_id;
      where.createdByAdminId = actor.account_id;
      if (query.branch_id && query.branch_id !== actor.branch_id) {
        return { items: [] };
      }
    } else {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cannot list accounts");
    }

    if (query.role && actor.role !== AccountRole.HOTEL_OWNER) where.role = query.role;
    const whereWithStatus = {
      ...where,
      status: { not: "deleted" },
    };

    const rows = await this.prisma.account.findMany({
      where: whereWithStatus,
      orderBy: { createdAt: "desc" },
      take: 200,
      include: { branch: { select: { displayName: true } } },
    });
    return {
      items: rows.map((row) => ({
        ...this.accountDto(row),
        branch_display_name: row.branch?.displayName ?? null,
        login_name: row.loginName,
        can_reset_password: this.canManageHotelAccountCredentials(actor, row),
        can_reset_credentials: this.canManageHotelAccountCredentials(actor, row),
        can_delete: this.canDeleteHotelAccount(actor, row),
        cascade_delete: row.role === AccountRole.BRANCH_ADMIN,
      })),
    };
  }

  async resetHotelAccountPassword(actor: AuthPrincipal, id: string, password: string) {
    const account = await this.requireManagedHotelAccount(actor, id);
    if (!this.canManageHotelAccountCredentials(actor, account)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "无权重置该账号密码");
    }
    if (!password || password.length < 6) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "新密码至少 6 位");
    }
    const passwordHash = await this.passwords.hash(password);
    const updated = await this.prisma.account.update({
      where: { id },
      data: { passwordHash },
    });
    await this.auth.revokeAllSessions(id);
    await this.audit.append({
      actor,
      hotelOwnerId: account.hotelOwnerId,
      hotelId: account.hotelId,
      branchId: account.branchId,
      action: AuditActions.ACCOUNT_GRANT,
      targetType: "Account",
      targetId: id,
      afterSummary: { purpose: "hotel.account.reset_password", role: account.role },
    });
    return { ...this.accountDto(updated), login_name: updated.loginName };
  }

  async resetHotelAccountCredentials(
    actor: AuthPrincipal,
    id: string,
    input: { login_name: string; password: string },
  ) {
    const account = await this.requireManagedHotelAccount(actor, id);
    if (!this.canManageHotelAccountCredentials(actor, account)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "无权重置该账号");
    }
    const loginName = input.login_name.trim();
    if (!loginName) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请填写新的登录账号");
    }
    if (!input.password || input.password.length < 6) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "新密码至少 6 位");
    }
    if (!account.hotelId) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "该账号没有酒店归属，无法重置登录名");
    }
    const duplicate = await this.prisma.account.findFirst({
      where: {
        hotelId: account.hotelId,
        loginName,
        NOT: { id },
        status: { not: "deleted" },
      },
    });
    if (duplicate) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "该酒店内登录名已被使用");
    }
    const passwordHash = await this.passwords.hash(input.password);
    const updated = await this.prisma.account.update({
      where: { id },
      data: { loginName, passwordHash },
    });
    await this.auth.revokeAllSessions(id);
    await this.audit.append({
      actor,
      hotelOwnerId: account.hotelOwnerId,
      hotelId: account.hotelId,
      branchId: account.branchId,
      action: AuditActions.ACCOUNT_GRANT,
      targetType: "Account",
      targetId: id,
      beforeSummary: { login_name: account.loginName },
      afterSummary: {
        purpose: "hotel.account.reset_credentials",
        login_name: loginName,
        role: account.role,
      },
    });
    return { ...this.accountDto(updated), login_name: updated.loginName };
  }

  async deleteHotelAccount(actor: AuthPrincipal, id: string, confirmCascade: boolean) {
    const account = await this.requireManagedHotelAccount(actor, id);
    if (!this.canDeleteHotelAccount(actor, account)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "无权删除该账号");
    }
    if (account.id === actor.account_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "不能删除自己的账号");
    }

    let dependents: Array<{ id: string; role: string; loginName: string | null }> = [];
    if (account.role === AccountRole.HOTEL_OWNER && this.isTopOps(actor)) {
      dependents = await this.prisma.account.findMany({
        where: {
          hotelOwnerId: account.hotelOwnerId,
          id: { not: account.id },
          role: {
            in: [
              AccountRole.HOTEL_OWNER,
              AccountRole.BRANCH_ADMIN,
              AccountRole.STAFF,
              AccountRole.AI,
            ],
          },
          status: { not: "deleted" },
        },
        select: { id: true, role: true, loginName: true },
      });
      if (dependents.length > 0 && !confirmCascade) {
        throw new PersistenceError(
          ErrorReasonCode.VALIDATION_FAILED,
          `删除酒店老板将同时删除该酒店下 ${dependents.length} 个账号，请确认后重试`,
          {
            needs_cascade_confirm: true,
            dependent_count: dependents.length,
            dependent_ids: dependents.map((row) => row.id),
          },
        );
      }
    } else if (account.role === AccountRole.BRANCH_ADMIN) {
      dependents = await this.prisma.account.findMany({
        where: {
          createdByAdminId: account.id,
          status: { not: "deleted" },
        },
        select: { id: true, role: true, loginName: true },
      });
      if (dependents.length > 0 && !confirmCascade) {
        throw new PersistenceError(
          ErrorReasonCode.VALIDATION_FAILED,
          `删除酒店经理将同时删除其下 ${dependents.length} 个账号，请确认后重试`,
          {
            needs_cascade_confirm: true,
            dependent_count: dependents.length,
            dependent_ids: dependents.map((row) => row.id),
          },
        );
      }
    }

    const targets = [account, ...dependents.map((row) => ({ id: row.id, loginName: row.loginName }))];
    for (const target of targets) {
      const current = await this.prisma.account.findUnique({ where: { id: target.id } });
      if (!current || current.status === "deleted") continue;
      await this.prisma.account.update({
        where: { id: target.id },
        data: {
          status: "deleted",
          loginName: `${current.loginName ?? "gone"}__deleted__${Date.now()}`,
        },
      });
      await this.auth.revokeAllSessions(target.id);
    }

    await this.audit.append({
      actor,
      hotelOwnerId: account.hotelOwnerId,
      hotelId: account.hotelId,
      branchId: account.branchId,
      action: AuditActions.ACCOUNT_GRANT,
      targetType: "Account",
      targetId: id,
      beforeSummary: {
        status: account.status,
        login_name: account.loginName,
        role: account.role,
      },
      afterSummary: {
        purpose: "hotel.account.delete",
        status: "deleted",
        cascaded_count: dependents.length,
      },
    });

    return {
      id: account.id,
      status: "deleted",
      cascaded_count: dependents.length,
      cascaded_ids: dependents.map((row) => row.id),
    };
  }

  private async requireManagedHotelAccount(actor: AuthPrincipal, id: string) {
    const account = await this.prisma.account.findUnique({ where: { id } });
    if (!account || account.status === "deleted") {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "账号不存在");
    }
    if (this.isTopOps(actor)) {
      if (this.platformRoles.has(account.role)) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "不能按酒店账号接口操作平台账号");
      }
      if (
        account.role !== AccountRole.HOTEL_OWNER &&
        account.role !== AccountRole.BRANCH_ADMIN &&
        account.role !== AccountRole.STAFF &&
        account.role !== AccountRole.AI
      ) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "不支持的账号类型");
      }
      return account;
    }
    if (actor.role === AccountRole.HOTEL_OWNER) {
      if (actor.hotel_owner_id !== account.hotelOwnerId) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能管理本酒店账号");
      }
      if (account.role === AccountRole.HOTEL_OWNER || this.platformRoles.has(account.role)) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "不能操作该账号");
      }
      return account;
    }
    if (actor.role === AccountRole.BRANCH_ADMIN) {
      const decision = this.policies.canManageAccount(actor, {
        id: account.id,
        hotel_owner_id: account.hotelOwnerId,
        hotel_id: account.hotelId,
        branch_id: account.branchId,
        role: account.role,
        created_by_admin_id: account.createdByAdminId,
      });
      if (!decision.allowed) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, decision.reason);
      }
      return account;
    }
    throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "无权管理该账号");
  }

  private isTopOps(actor: AuthPrincipal) {
    return actor.role === AccountRole.SYSTEM_ADMIN || actor.role === AccountRole.OPS_ADMIN;
  }

  private canPlatformManageHotelAccount(
    actor: AuthPrincipal,
    target: { id: string; role: string },
  ) {
    if (target.id === actor.account_id) return false;
    if (!this.isTopOps(actor)) return false;
    return (
      target.role === AccountRole.HOTEL_OWNER ||
      target.role === AccountRole.BRANCH_ADMIN ||
      target.role === AccountRole.STAFF ||
      target.role === AccountRole.AI
    );
  }

  private canManageHotelAccountCredentials(
    actor: AuthPrincipal,
    target: { id: string; role: string; hotelOwnerId: string; createdByAdminId: string | null; branchId: string | null; hotelId: string | null },
  ) {
    if (this.canPlatformManageHotelAccount(actor, target)) return true;
    if (target.id === actor.account_id) return false;
    if (actor.role === AccountRole.HOTEL_OWNER) {
      return (
        actor.hotel_owner_id === target.hotelOwnerId &&
        (target.role === AccountRole.BRANCH_ADMIN ||
          target.role === AccountRole.STAFF ||
          target.role === AccountRole.AI)
      );
    }
    if (actor.role === AccountRole.BRANCH_ADMIN) {
      return (
        (target.role === AccountRole.STAFF || target.role === AccountRole.AI) &&
        target.createdByAdminId === actor.account_id &&
        target.branchId === actor.branch_id
      );
    }
    return false;
  }

  private canDeleteHotelAccount(
    actor: AuthPrincipal,
    target: { id: string; role: string; hotelOwnerId: string; createdByAdminId: string | null; branchId: string | null },
  ) {
    return this.canManageHotelAccountCredentials(actor, {
      ...target,
      hotelId: null,
    });
  }

  async getAccount(actor: AuthPrincipal, id: string) {
    const account = await this.prisma.account.findUnique({ where: { id } });
    if (!account) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Account not found");

    const decision = this.policies.canManageAccount(actor, {
      id: account.id,
      hotel_owner_id: account.hotelOwnerId,
      hotel_id: account.hotelId,
      branch_id: account.branchId,
      role: account.role,
      created_by_admin_id: account.createdByAdminId,
    });

    if (actor.role === AccountRole.HOTEL_OWNER) {
      if (actor.hotel_owner_id !== account.hotelOwnerId) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cross-owner denied");
      }
    } else if (actor.role === AccountRole.BRANCH_ADMIN) {
      if (!decision.allowed) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, decision.reason);
      }
    } else if (!this.policies.isPlatformAdmin(actor)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cannot view account");
    }

    return this.accountDto(account);
  }

  async disableAccount(actor: AuthPrincipal, id: string, reason?: string) {
    const account = await this.prisma.account.findUnique({ where: { id } });
    if (!account) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Account not found");

    if (actor.role === AccountRole.STAFF) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Staff cannot disable accounts");
    }

    if (actor.role === AccountRole.BRANCH_ADMIN) {
      const decision = this.policies.canManageAccount(actor, {
        id: account.id,
        hotel_owner_id: account.hotelOwnerId,
        hotel_id: account.hotelId,
        branch_id: account.branchId,
        role: account.role,
        created_by_admin_id: account.createdByAdminId,
      });
      if (!decision.allowed) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, decision.reason);
      }
    } else if (actor.role === AccountRole.HOTEL_OWNER) {
      if (actor.hotel_owner_id !== account.hotelOwnerId) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cross-owner denied");
      }
    } else if (!this.policies.isPlatformAdmin(actor)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cannot disable account");
    }

    const updated = await this.prisma.account.update({
      where: { id },
      data: { status: AccountStatus.DISABLED },
    });
    await this.auth.revokeAllSessions(id);

    await this.audit.append({
      actor,
      hotelOwnerId: account.hotelOwnerId,
      hotelId: account.hotelId,
      branchId: account.branchId,
      action: AuditActions.ACCOUNT_GRANT,
      targetType: "Account",
      targetId: id,
      reason: reason ?? "disabled",
      beforeSummary: { status: account.status },
      afterSummary: { status: AccountStatus.DISABLED },
    });

    return this.accountDto(updated);
  }

  async listBranches(actor: AuthPrincipal, hotelId: string) {
    const hotel = await this.prisma.hotel.findUnique({ where: { id: hotelId } });
    if (!hotel) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Hotel not found");

    if (this.policies.isPlatformAdmin(actor)) {
      // ok
    } else if (actor.role === AccountRole.HOTEL_OWNER) {
      if (actor.hotel_owner_id !== hotel.hotelOwnerId) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cross-owner denied");
      }
    } else if (actor.role === AccountRole.BRANCH_ADMIN) {
      if (actor.hotel_id !== hotelId) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cross-hotel denied");
      }
    } else {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cannot list branches");
    }

    const where =
      actor.role === AccountRole.BRANCH_ADMIN
        ? { hotelId, id: actor.branch_id ?? undefined }
        : { hotelId };

    const rows = await this.prisma.hotelBranch.findMany({
      where,
      orderBy: { createdAt: "asc" },
    });

    return {
      items: rows.map((b) => ({
        id: b.id,
        display_name: b.displayName,
        hotel_owner_id: b.hotelOwnerId,
        hotel_id: b.hotelId,
        branch_id: b.id,
        status: b.status,
        created_at: b.createdAt.toISOString(),
        updated_at: b.updatedAt.toISOString(),
      })),
    };
  }

  private accountDto(account: {
    id: string;
    displayName: string;
    hotelOwnerId: string;
    hotelId: string | null;
    branchId: string | null;
    role: string;
    createdByAdminId: string | null;
    status: string;
    departmentId: string | null;
    capabilities: string[];
    sessionVersion: number;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: account.id,
      display_name: account.displayName,
      hotel_owner_id: account.hotelOwnerId,
      hotel_id: account.hotelId,
      branch_id: account.branchId,
      role: account.role,
      created_by_admin_id: account.createdByAdminId,
      status: account.status,
      department_id: account.departmentId,
      capabilities: account.capabilities,
      session_version: account.sessionVersion,
      created_at: account.createdAt.toISOString(),
      updated_at: account.updatedAt.toISOString(),
    };
  }
}
