import { Injectable, type OnModuleInit } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, AccountStatus, AiKind, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AiVoiceCatalogService } from "../voice/ai-voice-catalog.service";
import { AiAvatarService } from "../ai-avatar/ai-avatar.service";
import { AccessPolicyService } from "../access-control/access-policy.service";
import { AuditActions, AuditService } from "../audit/audit.service";
import { AuthService } from "../auth/auth.service";
import { normalizePublicHotelId } from "../auth/auth.service";
import { PasswordService } from "../auth/password.service";
import { PrismaService } from "../../prisma/prisma.service";
import { ensurePublicHotelId, generatePublicHotelId, isPublicHotelIdConflict } from "./public-hotel-id";
import { canAccessBranch, isHotelElevated, managedBranchIds } from "../access-control/branch-scope";
import { isAccountOnline } from "../auth/account-presence";
import { parseAiProfile, parseRoomNumber, type ParsedAiProfile } from "./ai-profile";
import { normalizeBranchTimeZone, safeBranchTimeZone } from "../../common/timezone";

@Injectable()
export class OrganizationService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: AccessPolicyService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly passwords: PasswordService,
    private readonly voiceCatalog: AiVoiceCatalogService,
    private readonly avatars: AiAvatarService,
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
      AccountRole.HOTEL_VP,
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
          row.role === AccountRole.BRANCH_ADMIN ||
          row.role === AccountRole.HOTEL_VP ||
          row.role === AccountRole.HOTEL_OWNER,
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
    timezone?: string;
  }) {
    const hotel = await this.prisma.hotel.findUnique({ where: { id: input.hotel_id } });
    if (!hotel) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Hotel not found");
    if (!isHotelElevated(actor.role) || actor.hotel_owner_id !== hotel.hotelOwnerId) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只有老板或副总可以创建分店");
    }
    if (actor.role === AccountRole.HOTEL_VP && actor.hotel_id && actor.hotel_id !== hotel.id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能在本酒店创建分店");
    }

    const branch = await this.prisma.hotelBranch.create({
      data: {
        hotelOwnerId: hotel.hotelOwnerId,
        hotelId: hotel.id,
        displayName: input.display_name,
        timezone: this.parseTimezoneOrThrow(input.timezone),
        // 副总自建分店初始归自己管；老板建的先不挂副总
        managedByAccountId: actor.role === AccountRole.HOTEL_VP ? actor.account_id : null,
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
      afterSummary: {
        display_name: branch.displayName,
        timezone: safeBranchTimeZone(branch.timezone),
        managed_by_account_id: branch.managedByAccountId,
      },
    });

    return this.branchDto(branch);
  }

  /** 老板把单个分店（=该店唯一经理）划给某副总；传 null 收回 */
  async setBranchManagedBy(
    actor: AuthPrincipal,
    branchId: string,
    input: { managed_by_account_id: string | null },
  ) {
    if (actor.role !== AccountRole.HOTEL_OWNER || !actor.hotel_owner_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只有老板可以划定分店归属副总");
    }
    const branch = await this.prisma.hotelBranch.findUnique({ where: { id: branchId } });
    if (!branch || branch.hotelOwnerId !== actor.hotel_owner_id) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "分店不存在");
    }
    const vpId = input.managed_by_account_id?.trim() || null;
    if (vpId) {
      const vp = await this.prisma.account.findUnique({ where: { id: vpId } });
      if (!vp || vp.status === "deleted" || vp.role !== AccountRole.HOTEL_VP) {
        throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "副总账号不存在");
      }
      if (vp.hotelOwnerId !== actor.hotel_owner_id || vp.hotelId !== branch.hotelId) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能划给本酒店副总");
      }
    }
    const updated = await this.prisma.hotelBranch.update({
      where: { id: branch.id },
      data: { managedByAccountId: vpId },
      include: { managedBy: { select: { id: true, displayName: true } } },
    });
    await this.audit.append({
      actor,
      hotelOwnerId: actor.hotel_owner_id,
      hotelId: branch.hotelId,
      branchId: branch.id,
      action: AuditActions.ACCOUNT_GRANT,
      targetType: "HotelBranch",
      targetId: branch.id,
      afterSummary: {
        purpose: "hotel.branch.managed_by",
        managed_by_account_id: vpId,
      },
    });
    return {
      ...this.branchDto(updated),
      managed_by_account_id: updated.managedByAccountId,
      managed_by_display_name: updated.managedBy?.displayName ?? null,
    };
  }

  /** 老板设置副总管辖分店（可移交：勾上即划给该副总，取消勾选则收回） */
  async setVpManagedBranches(
    actor: AuthPrincipal,
    vpAccountId: string,
    input: { branch_ids: string[] },
  ) {
    if (actor.role !== AccountRole.HOTEL_OWNER || !actor.hotel_owner_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只有老板可以设置副总管辖范围");
    }
    const vp = await this.prisma.account.findUnique({ where: { id: vpAccountId } });
    if (!vp || vp.status === "deleted" || vp.role !== AccountRole.HOTEL_VP) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "副总账号不存在");
    }
    if (vp.hotelOwnerId !== actor.hotel_owner_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能管理本酒店副总");
    }
    const wanted = [...new Set(input.branch_ids.map((id) => id.trim()).filter(Boolean))];
    const hotelId = vp.hotelId;
    if (!hotelId) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "副总缺少酒店归属");
    }
    if (wanted.length > 0) {
      const branches = await this.prisma.hotelBranch.findMany({
        where: { id: { in: wanted }, hotelId },
        select: { id: true },
      });
      if (branches.length !== wanted.length) {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "存在不属于本酒店的分店");
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.hotelBranch.updateMany({
        where: { managedByAccountId: vp.id, id: { notIn: wanted.length ? wanted : ["__none__"] } },
        data: { managedByAccountId: null },
      });
      if (wanted.length > 0) {
        await tx.hotelBranch.updateMany({
          where: { id: { in: wanted }, hotelId },
          data: { managedByAccountId: vp.id },
        });
      }
    });

    await this.audit.append({
      actor,
      hotelOwnerId: actor.hotel_owner_id,
      hotelId,
      branchId: null,
      action: AuditActions.ACCOUNT_GRANT,
      targetType: "Account",
      targetId: vp.id,
      afterSummary: { purpose: "hotel.vp.managed_branches", branch_ids: wanted },
    });

    const items = await this.prisma.hotelBranch.findMany({
      where: { managedByAccountId: vp.id },
      orderBy: { createdAt: "asc" },
    });
    return {
      account_id: vp.id,
      managed_branch_ids: items.map((b) => b.id),
      items: items.map((b) => this.branchDto(b)),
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
    /** 新建分店时的 IANA 时区；不传则默认 Asia/Shanghai */
    branch_timezone?: string;
    department_id?: string | null;
    /** 仅 AI 账号：对客 TTS 音色 speaker id */
    voice_speaker?: string | null;
    /** 仅 AI 账号：room | front_desk | broadcast */
    ai_kind?: string | null;
    /** 仅 AI 账号：人设（必填） */
    age?: number | string | null;
    gender?: string | null;
    height_cm?: number | string | null;
    personality?: string | null;
    /** 仅客房 AI：房间号（必填） */
    room_number?: string | null;
    /** 仅 AI 账号：已生成的形象（ai_avatars.id），可空 */
    avatar_id?: string | null;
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
      (isHotelElevated(actor.role) && Boolean(input.branch_id));
    const actingAsElevatedGlobal =
      isHotelElevated(actor.role) && !actingAsBranchManager;

    const target = {
      id: "new",
      hotel_owner_id: actor.hotel_owner_id ?? "",
      hotel_id: input.hotel_id,
      branch_id: input.branch_id ?? null,
      role: input.role,
      created_by_admin_id:
        actor.role === AccountRole.BRANCH_ADMIN || actor.role === AccountRole.HOTEL_VP
          ? actor.account_id
          : null,
    };

    // Pre-check with intended ownership fields
    if (actingAsElevatedGlobal) {
      if (actor.role === AccountRole.HOTEL_OWNER && input.role === AccountRole.HOTEL_VP) {
        // 老板全局：生成副总（不绑分店；管辖范围另设）
      } else if (input.role === AccountRole.BRANCH_ADMIN) {
        if (!input.branch_id && !input.branch_display_name?.trim()) {
          throw new PersistenceError(
            ErrorReasonCode.VALIDATION_FAILED,
            "请填写该经理所代表的分店酒店名称",
          );
        }
      } else {
        throw new PersistenceError(
          ErrorReasonCode.FORBIDDEN,
          actor.role === AccountRole.HOTEL_OWNER
            ? "老板全局模式可生成副总或酒店经理；切到分店后可生成本店下级"
            : "副总全局模式只能生成酒店经理；切到分店后可生成本店下级",
        );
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
      if (actor.role === AccountRole.HOTEL_VP && !canAccessBranch(actor, input.branch_id)) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能在管辖分店内生成下级");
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
    if (isHotelElevated(actor.role) && hotel.hotelOwnerId !== actor.hotel_owner_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能在本酒店生成账号");
    }
    if (
      (actor.role === AccountRole.BRANCH_ADMIN || actor.role === AccountRole.HOTEL_VP) &&
      hotel.id !== actor.hotel_id
    ) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能在本酒店生成账号");
    }
    if (input.branch_id) {
      const branch = await this.prisma.hotelBranch.findUnique({ where: { id: input.branch_id } });
      if (!branch || branch.hotelId !== hotel.id) {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "分店不属于该酒店");
      }
      if (actor.role === AccountRole.HOTEL_VP && !canAccessBranch(actor, branch.id)) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能在管辖分店内操作");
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
      isHotelElevated(actor.role) &&
      input.role === AccountRole.BRANCH_ADMIN &&
      !input.branch_id;
    const branchName = input.branch_display_name?.trim() ?? "";
    if (createsOwnBranch && (branchName.length < 1 || branchName.length > 64)) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "分店酒店名称需为 1 到 64 个字符");
    }
    if (input.role === AccountRole.HOTEL_VP && actor.role !== AccountRole.HOTEL_OWNER) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只有老板可以创建副总账号");
    }

    let resolvedAiKind: string | null = null;
    if (input.role === AccountRole.AI) {
      const kind = (input.ai_kind?.trim() || AiKind.ROOM) as string;
      if (![AiKind.ROOM, AiKind.FRONT_DESK, AiKind.BROADCAST].includes(kind as typeof AiKind.ROOM)) {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "无效的 AI 类型");
      }
      resolvedAiKind = kind;
    }

    // AI 人设（所有 AI 必填）与客房 AI 房间号
    let aiProfile: ParsedAiProfile | null = null;
    let aiRoomNumber: string | null = null;
    if (input.role === AccountRole.AI) {
      aiProfile = parseAiProfile(input);
      if (resolvedAiKind === AiKind.ROOM) {
        aiRoomNumber = parseRoomNumber(input.room_number);
        await this.assertRoomAvailableForAi(hotel.id, input.branch_id ?? "", aiRoomNumber, null);
      }
    }
    const aiAvatarId = input.role === AccountRole.AI ? input.avatar_id?.trim() || null : null;
    if (aiAvatarId) await this.avatars.assertBindable(hotel.id, aiAvatarId);

    // 老板/副总在分店模式下建下级：尽量挂到该店经理名下，便于经理通讯录可见
    let createdByAdminId: string | null =
      actor.role === AccountRole.BRANCH_ADMIN || actor.role === AccountRole.HOTEL_VP
        ? actor.account_id
        : null;
    if (isHotelElevated(actor.role) && actingAsBranchManager && input.branch_id) {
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
      createdByAdminId =
        manager?.id ?? (actor.role === AccountRole.HOTEL_VP ? actor.account_id : actor.account_id);
    }
    if (input.role === AccountRole.HOTEL_VP) {
      createdByAdminId = actor.account_id;
    }
    if (input.role === AccountRole.BRANCH_ADMIN && actor.role === AccountRole.HOTEL_VP) {
      createdByAdminId = actor.account_id;
    }

    const account = await this.prisma.$transaction(async (tx) => {
      let branchId = input.branch_id ?? null;
      if (createsOwnBranch) {
        const branch = await tx.hotelBranch.create({
          data: {
            hotelOwnerId: hotel.hotelOwnerId,
            hotelId: hotel.id,
            displayName: branchName,
            timezone: this.parseTimezoneOrThrow(input.branch_timezone),
            managedByAccountId: actor.role === AccountRole.HOTEL_VP ? actor.account_id : null,
            status: AccountStatus.ACTIVE,
          },
        });
        branchId = branch.id;
      }
      return tx.account.create({
        data: {
          hotelOwnerId: hotel.hotelOwnerId,
          hotelId: hotel.id,
          branchId: input.role === AccountRole.HOTEL_VP ? null : branchId,
          role: input.role,
          displayName: input.display_name.trim(),
          loginName,
          passwordHash,
          createdByAdminId,
          departmentId: input.department_id ?? null,
          status: AccountStatus.ACTIVE,
          capabilities: [],
          avatarId: aiAvatarId,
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
        await this.voiceCatalog.assertSelectable(speaker);
        const kind = resolvedAiKind ?? AiKind.ROOM;
        const hotelId = account.hotelId;
        const branchId = account.branchId;
        const ai = await this.prisma.$transaction(async (tx) => {
          // 客房 AI：按房间号找房，没有就在本分店建房，并绑定
          let roomId: string | null = null;
          if (kind === AiKind.ROOM && aiRoomNumber) {
            const room =
              (await tx.room.findUnique({
                where: { hotelId_roomNumber: { hotelId, roomNumber: aiRoomNumber } },
              })) ??
              (await tx.room.create({
                data: {
                  hotelOwnerId: account.hotelOwnerId,
                  hotelId,
                  branchId,
                  roomNumber: aiRoomNumber,
                  displayName: aiRoomNumber,
                  status: AccountStatus.ACTIVE,
                },
              }));
            roomId = room.id;
          }
          const created = await tx.aIInstance.create({
            data: {
              hotelOwnerId: account.hotelOwnerId,
              hotelId,
              branchId,
              displayName: account.displayName,
              role: AccountRole.AI,
              kind,
              // 前台/播报默认开放；客房 AI 需显式「下达开放」
              serviceOpen: kind === AiKind.ROOM ? false : true,
              createdByAdminId: createdByAdminId ?? actor.account_id,
              voiceSpeaker: speaker,
              profileAge: aiProfile?.age ?? null,
              profileGender: aiProfile?.gender ?? null,
              profileHeightCm: aiProfile?.heightCm ?? null,
              profilePersonality: aiProfile?.personality ?? null,
              avatarId: aiAvatarId,
              roomId,
              status: AccountStatus.ACTIVE,
            },
          });
          if (roomId) {
            await tx.aiBindingHistory.create({
              data: {
                hotelOwnerId: account.hotelOwnerId,
                hotelId,
                branchId,
                aiInstanceId: created.id,
                roomId,
                action: "bind",
                boundAt: new Date(),
              },
            });
          }
          return created;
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
              AccountRole.HOTEL_VP,
              AccountRole.BRANCH_ADMIN,
              AccountRole.STAFF,
              AccountRole.FRONT_DESK,
              AccountRole.AI,
            ],
          };
    } else if (actor.role === AccountRole.HOTEL_VP) {
      const ids = managedBranchIds(actor);
      if (query.branch_id && !canAccessBranch(actor, query.branch_id)) {
        return { items: [] };
      }
      const scoped = await this.prisma.account.findMany({
        where: {
          hotelOwnerId: actor.hotel_owner_id ?? undefined,
          hotelId: actor.hotel_id ?? undefined,
          status: { not: "deleted" },
          ...(query.role ? { role: query.role } : {}),
          OR: [
            { id: actor.account_id },
            {
              branchId: query.branch_id
                ? query.branch_id
                : { in: ids.length > 0 ? ids : ["__none__"] },
              role: {
                in: [
                  AccountRole.BRANCH_ADMIN,
                  AccountRole.STAFF,
                  AccountRole.FRONT_DESK,
                  AccountRole.AI,
                ],
              },
            },
          ],
        },
        orderBy: { createdAt: "desc" },
        take: 200,
        include: {
          branch: {
            select: {
              displayName: true,
              managedByAccountId: true,
              managedBy: { select: { id: true, displayName: true } },
            },
          },
        },
      });
      return this.mapAccountListItems(actor, scoped);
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
      include: {
        branch: {
          select: {
            displayName: true,
            managedByAccountId: true,
            managedBy: { select: { id: true, displayName: true } },
          },
        },
      },
    });

    // AI 账号：带上人设 / 房间号 / 类型，供编辑
    const aiAccountIds = rows.filter((row) => row.role === AccountRole.AI).map((row) => row.id);
    const aiContacts = aiAccountIds.length
      ? await this.prisma.contact.findMany({
          where: { accountId: { in: aiAccountIds }, aiInstanceId: { not: null } },
          select: {
            accountId: true,
            aiInstance: { include: { room: { select: { roomNumber: true } } } },
          },
        })
      : [];
    const aiByAccount = new Map(
      aiContacts.map((contact) => [contact.accountId as string, contact.aiInstance]),
    );

    return this.mapAccountListItems(actor, rows, aiByAccount);
  }

  private async mapAccountListItems(
    actor: AuthPrincipal,
    rows: Array<{
      id: string;
      hotelOwnerId: string;
      hotelId: string | null;
      branchId: string | null;
      role: string;
      displayName: string;
      loginName: string | null;
      createdByAdminId: string | null;
      avatarId: string | null;
      lastSeenAt: Date | null;
      status: string;
      departmentId: string | null;
      capabilities: string[];
      sessionVersion: number;
      createdAt: Date;
      updatedAt: Date;
      branch?: {
        displayName: string;
        managedByAccountId?: string | null;
        managedBy?: { id: string; displayName: string } | null;
      } | null;
    }>,
    aiByAccount?: Map<string, {
      id: string;
      kind: string;
      voiceSpeaker: string | null;
      profileAge: number | null;
      profileGender: string | null;
      profileHeightCm: number | null;
      profilePersonality: string | null;
      avatarId: string | null;
      room?: { roomNumber: string } | null;
    } | null>,
  ) {
    let aiMap = aiByAccount;
    if (!aiMap) {
      const aiAccountIds = rows.filter((row) => row.role === AccountRole.AI).map((row) => row.id);
      const aiContacts = aiAccountIds.length
        ? await this.prisma.contact.findMany({
            where: { accountId: { in: aiAccountIds }, aiInstanceId: { not: null } },
            select: {
              accountId: true,
              aiInstance: { include: { room: { select: { roomNumber: true } } } },
            },
          })
        : [];
      aiMap = new Map(
        aiContacts.map((contact) => [contact.accountId as string, contact.aiInstance]),
      );
    }
    const vpIds = rows.filter((row) => row.role === AccountRole.HOTEL_VP).map((row) => row.id);
    const managedBranches =
      vpIds.length > 0
        ? await this.prisma.hotelBranch.findMany({
            where: { managedByAccountId: { in: vpIds } },
            select: { id: true, displayName: true, managedByAccountId: true },
            orderBy: { displayName: "asc" },
          })
        : [];
    const branchesByVp = new Map<string, Array<{ branch_id: string; display_name: string }>>();
    for (const branch of managedBranches) {
      const vpId = branch.managedByAccountId;
      if (!vpId) continue;
      const list = branchesByVp.get(vpId) ?? [];
      list.push({ branch_id: branch.id, display_name: branch.displayName });
      branchesByVp.set(vpId, list);
    }

    return {
      items: rows.map((row) => {
        const instance = aiMap?.get(row.id) ?? null;
        const canManage = this.canManageHotelAccountCredentials(actor, row);
        const canEditOrg =
          actor.role === AccountRole.HOTEL_OWNER &&
          canManage &&
          (row.role === AccountRole.HOTEL_VP || row.role === AccountRole.BRANCH_ADMIN);
        return {
          ...this.accountDto(row),
          branch_display_name: row.branch?.displayName ?? null,
          managed_by_account_id: row.branch?.managedByAccountId ?? null,
          managed_by_display_name: row.branch?.managedBy?.displayName ?? null,
          managed_branches:
            row.role === AccountRole.HOTEL_VP ? (branchesByVp.get(row.id) ?? []) : undefined,
          login_name: row.loginName,
          avatar_id: row.avatarId ?? instance?.avatarId ?? null,
          online: isAccountOnline(row.lastSeenAt),
          can_reset_password: canManage,
          can_reset_credentials: canManage,
          can_edit_ai: row.role === AccountRole.AI && Boolean(instance) && canManage,
          can_edit_org: canEditOrg,
          can_delete: this.canDeleteHotelAccount(actor, row),
          cascade_delete:
            row.role === AccountRole.BRANCH_ADMIN || row.role === AccountRole.HOTEL_VP,
          ai: instance
            ? {
                ai_instance_id: instance.id,
                kind: instance.kind,
                voice_speaker: instance.voiceSpeaker,
                age: instance.profileAge,
                gender: instance.profileGender,
                height_cm: instance.profileHeightCm,
                personality: instance.profilePersonality,
                avatar_id: instance.avatarId,
                room_number: instance.room?.roomNumber ?? null,
              }
            : null,
        };
      }),
    };
  }

  /** 房间号可用：已存在则须属于该分店，且没有别的在用 AI（excludeAiId 为当前正在编辑的 AI） */
  private async assertRoomAvailableForAi(
    hotelId: string,
    branchId: string,
    roomNumber: string,
    excludeAiId: string | null,
  ) {
    const existingRoom = await this.prisma.room.findUnique({
      where: { hotelId_roomNumber: { hotelId, roomNumber } },
    });
    if (!existingRoom) return;
    if (existingRoom.branchId !== branchId) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, `房间号 ${roomNumber} 属于其他分店`);
    }
    const occupied = await this.prisma.aIInstance.findFirst({
      where: {
        roomId: existingRoom.id,
        status: AccountStatus.ACTIVE,
        ...(excludeAiId ? { id: { not: excludeAiId } } : {}),
      },
      select: { id: true },
    });
    if (occupied) {
      throw new PersistenceError(
        ErrorReasonCode.CONFLICT,
        `房间 ${roomNumber} 已有客房 AI，请换一个房间号`,
      );
    }
  }

  /** 编辑 AI 账号：名称 / 音色 / 人设 / 房间号（客房 AI）。类型不可改。 */
  async updateAiAccount(
    actor: AuthPrincipal,
    accountId: string,
    input: {
      display_name?: string | null;
      voice_speaker?: string | null;
      age?: number | string | null;
      gender?: string | null;
      height_cm?: number | string | null;
      personality?: string | null;
      room_number?: string | null;
      /** 不传 = 不改；传 null / 空串 = 清除形象；传 id = 换成新形象 */
      avatar_id?: string | null;
    },
  ) {
    const account = await this.requireManagedHotelAccount(actor, accountId);
    if (account.role !== AccountRole.AI) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "只能编辑 AI 账号");
    }
    if (!this.canManageHotelAccountCredentials(actor, account)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "无权编辑该账号");
    }
    if (!account.hotelId || !account.branchId) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "该 AI 没有分店归属");
    }
    const hotelId = account.hotelId;
    const branchId = account.branchId;

    const contact = await this.prisma.contact.findFirst({
      where: { accountId: account.id, aiInstanceId: { not: null } },
      select: { id: true, aiInstanceId: true },
    });
    const instance = contact?.aiInstanceId
      ? await this.prisma.aIInstance.findUnique({ where: { id: contact.aiInstanceId } })
      : null;
    if (!contact || !instance) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "未找到该 AI 的实例");
    }

    const displayName = input.display_name?.trim() || account.displayName;
    if (displayName.length > 64) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "名称不能超过 64 个字符");
    }
    const profile = parseAiProfile(input);
    const voiceSpeaker =
      input.voice_speaker === undefined ? instance.voiceSpeaker : input.voice_speaker?.trim() || null;
    await this.voiceCatalog.assertSelectable(voiceSpeaker, instance.voiceSpeaker);

    // 形象：undefined 不改；空 = 清除；有值 = 换新（须属于本酒店）
    const nextAvatarId =
      input.avatar_id === undefined ? instance.avatarId : input.avatar_id?.trim() || null;
    if (nextAvatarId && nextAvatarId !== instance.avatarId) {
      await this.avatars.assertBindable(hotelId, nextAvatarId);
    }

    // 房间：只有客房 AI 有房间号
    let nextRoomNumber: string | null = null;
    let roomChanged = false;
    if (instance.kind === AiKind.ROOM) {
      nextRoomNumber = parseRoomNumber(input.room_number);
      const currentRoom = instance.roomId
        ? await this.prisma.room.findUnique({ where: { id: instance.roomId }, select: { roomNumber: true } })
        : null;
      roomChanged = currentRoom?.roomNumber !== nextRoomNumber;
      if (roomChanged) {
        await this.assertRoomAvailableForAi(hotelId, branchId, nextRoomNumber, instance.id);
        // 旧房间有在住住次时不允许换房，避免住次与房间脱节
        if (instance.roomId) {
          const activeStay = await this.prisma.stay.findFirst({
            where: { roomId: instance.roomId, status: "active" },
            select: { id: true },
          });
          if (activeStay) {
            throw new PersistenceError(
              ErrorReasonCode.CONFLICT,
              "该房间有在住住次，请先退房再修改房间号",
            );
          }
        }
      }
    }

    await this.prisma.$transaction(async (tx) => {
      let roomId = instance.roomId;
      if (roomChanged && nextRoomNumber) {
        const room =
          (await tx.room.findUnique({
            where: { hotelId_roomNumber: { hotelId, roomNumber: nextRoomNumber } },
          })) ??
          (await tx.room.create({
            data: {
              hotelOwnerId: account.hotelOwnerId,
              hotelId,
              branchId,
              roomNumber: nextRoomNumber,
              displayName: nextRoomNumber,
              status: AccountStatus.ACTIVE,
            },
          }));
        const now = new Date();
        if (instance.roomId) {
          await tx.aiBindingHistory.create({
            data: {
              hotelOwnerId: account.hotelOwnerId,
              hotelId,
              branchId,
              aiInstanceId: instance.id,
              roomId: instance.roomId,
              action: "unbind",
              unboundAt: now,
            },
          });
        }
        await tx.aiBindingHistory.create({
          data: {
            hotelOwnerId: account.hotelOwnerId,
            hotelId,
            branchId,
            aiInstanceId: instance.id,
            roomId: room.id,
            action: "bind",
            boundAt: now,
          },
        });
        roomId = room.id;
      }
      await tx.aIInstance.update({
        where: { id: instance.id },
        data: {
          displayName,
          voiceSpeaker,
          profileAge: profile.age,
          profileGender: profile.gender,
          profileHeightCm: profile.heightCm,
          profilePersonality: profile.personality,
          avatarId: nextAvatarId,
          roomId,
        },
      });
      // 账号上的头像与 AI 实例的形象保持一致（聊天 / 通讯录读账号上的）
      await tx.account.update({
        where: { id: account.id },
        data: { avatarId: nextAvatarId, ...(displayName !== account.displayName ? { displayName } : {}) },
      });
      if (displayName !== account.displayName) {
        await tx.contact.updateMany({
          where: { accountId: account.id },
          data: { displayName },
        });
      }
    });
    // 换了 / 清了形象：旧的没人用就删掉
    if (instance.avatarId && instance.avatarId !== nextAvatarId) {
      await this.avatars.deleteIfUnused(instance.avatarId);
    }

    await this.audit.append({
      actor,
      hotelOwnerId: account.hotelOwnerId,
      hotelId,
      branchId,
      action: AuditActions.ACCOUNT_GRANT,
      targetType: "Account",
      targetId: account.id,
      afterSummary: {
        purpose: "hotel.account.update_ai",
        ai_kind: instance.kind,
        room_number: nextRoomNumber,
        room_changed: roomChanged,
      },
    });

    return { ok: true as const, id: account.id };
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
    } else if (account.role === AccountRole.BRANCH_ADMIN || account.role === AccountRole.HOTEL_VP) {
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
          `删除${account.role === AccountRole.HOTEL_VP ? "副总" : "酒店经理"}将同时删除其下 ${dependents.length} 个账号，请确认后重试`,
          {
            needs_cascade_confirm: true,
            dependent_count: dependents.length,
            dependent_ids: dependents.map((row) => row.id),
          },
        );
      }
    }

    if (account.role === AccountRole.HOTEL_VP) {
      await this.prisma.hotelBranch.updateMany({
        where: { managedByAccountId: account.id },
        data: { managedByAccountId: null },
      });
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
        account.role !== AccountRole.HOTEL_VP &&
        account.role !== AccountRole.BRANCH_ADMIN &&
        account.role !== AccountRole.STAFF &&
        account.role !== AccountRole.FRONT_DESK &&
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
    if (actor.role === AccountRole.HOTEL_VP) {
      if (actor.hotel_owner_id !== account.hotelOwnerId) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能管理本酒店账号");
      }
      if (
        account.role === AccountRole.HOTEL_OWNER ||
        account.role === AccountRole.HOTEL_VP ||
        this.platformRoles.has(account.role)
      ) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "不能操作该账号");
      }
      if (account.branchId && !canAccessBranch(actor, account.branchId)) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能管理管辖分店内的账号");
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
        (target.role === AccountRole.HOTEL_VP ||
          target.role === AccountRole.BRANCH_ADMIN ||
          target.role === AccountRole.STAFF ||
          target.role === AccountRole.FRONT_DESK ||
          target.role === AccountRole.AI)
      );
    }
    if (actor.role === AccountRole.HOTEL_VP) {
      return (
        actor.hotel_owner_id === target.hotelOwnerId &&
        Boolean(target.branchId && canAccessBranch(actor, target.branchId)) &&
        (target.role === AccountRole.BRANCH_ADMIN ||
          target.role === AccountRole.STAFF ||
          target.role === AccountRole.FRONT_DESK ||
          target.role === AccountRole.AI)
      );
    }
    if (actor.role === AccountRole.BRANCH_ADMIN) {
      return (
        (target.role === AccountRole.STAFF ||
          target.role === AccountRole.FRONT_DESK ||
          target.role === AccountRole.AI) &&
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
    } else if (actor.role === AccountRole.HOTEL_VP) {
      if (!decision.allowed) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, decision.reason);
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

    if (actor.role === AccountRole.BRANCH_ADMIN || actor.role === AccountRole.HOTEL_VP) {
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
    } else if (actor.role === AccountRole.HOTEL_VP) {
      if (actor.hotel_owner_id !== hotel.hotelOwnerId || actor.hotel_id !== hotelId) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cross-hotel denied");
      }
    } else if (actor.role === AccountRole.BRANCH_ADMIN) {
      if (actor.hotel_id !== hotelId) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cross-hotel denied");
      }
    } else {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cannot list branches");
    }

    const vpIds = managedBranchIds(actor);
    const where =
      actor.role === AccountRole.BRANCH_ADMIN
        ? { hotelId, id: actor.branch_id ?? undefined }
        : actor.role === AccountRole.HOTEL_VP
          ? { hotelId, id: { in: vpIds.length > 0 ? vpIds : ["__none__"] } }
          : { hotelId };

    const rows = await this.prisma.hotelBranch.findMany({
      where,
      orderBy: { createdAt: "asc" },
      include: {
        managedBy: { select: { id: true, displayName: true } },
      },
    });

    return {
      items: rows.map((b) => ({
        ...this.branchDto(b),
        managed_by_account_id: b.managedByAccountId,
        managed_by_display_name: b.managedBy?.displayName ?? null,
      })),
    };
  }

  private parseTimezoneOrThrow(input?: string | null): string {
    try {
      return normalizeBranchTimeZone(input);
    } catch {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请填写有效的 IANA 时区，例如 Asia/Tokyo");
    }
  }

  private branchDto(branch: {
    id: string;
    displayName: string;
    hotelOwnerId: string;
    hotelId: string;
    managedByAccountId?: string | null;
    timezone?: string | null;
    status: string;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: branch.id,
      display_name: branch.displayName,
      hotel_owner_id: branch.hotelOwnerId,
      hotel_id: branch.hotelId,
      branch_id: branch.id,
      managed_by_account_id: branch.managedByAccountId ?? null,
      timezone: safeBranchTimeZone(branch.timezone),
      status: branch.status,
      created_at: branch.createdAt.toISOString(),
      updated_at: branch.updatedAt.toISOString(),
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
