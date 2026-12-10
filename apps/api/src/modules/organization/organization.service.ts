import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, AccountStatus, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AccessPolicyService } from "../access-control/access-policy.service";
import { AuditActions, AuditService } from "../audit/audit.service";
import { AuthService } from "../auth/auth.service";
import { PasswordService } from "../auth/password.service";
import { PrismaService } from "../../prisma/prisma.service";

@Injectable()
export class OrganizationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: AccessPolicyService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly passwords: PasswordService,
  ) {}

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
    const created = await this.prisma.$transaction(async (tx) => {
      const ownerOrg = await tx.hotelOwner.create({
        data: { displayName: input.display_name, status: AccountStatus.ACTIVE },
      });
      const hotel = await tx.hotel.create({
        data: {
          hotelOwnerId: ownerOrg.id,
          displayName: input.hotel_display_name,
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
    department_id?: string | null;
  }) {
    if (actor.role === AccountRole.STAFF) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Staff cannot create accounts");
    }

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
    if (actor.role === AccountRole.HOTEL_OWNER) {
      if (input.role !== AccountRole.BRANCH_ADMIN) {
        throw new PersistenceError(
          ErrorReasonCode.FORBIDDEN,
          "Owner creates branch admins via this API; staff/AI via admin",
        );
      }
      if (!input.branch_id) {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "branch_id required");
      }
    } else if (actor.role === AccountRole.BRANCH_ADMIN) {
      if (input.role !== AccountRole.STAFF) {
        throw new PersistenceError(
          ErrorReasonCode.FORBIDDEN,
          "Branch admin may only create staff accounts",
        );
      }
      if (input.branch_id !== actor.branch_id) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cannot create outside own branch");
      }
      const decision = this.policies.canManageAccount(actor, {
        ...target,
        created_by_admin_id: actor.account_id,
      });
      if (!decision.allowed) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, decision.reason);
      }
    } else if (!this.policies.isPlatformAdmin(actor)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cannot create accounts");
    }

    const hotel = await this.prisma.hotel.findUnique({ where: { id: input.hotel_id } });
    if (!hotel) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Hotel not found");

    const passwordHash = await this.passwords.hash(input.password);
    const account = await this.prisma.account.create({
      data: {
        hotelOwnerId: hotel.hotelOwnerId,
        hotelId: hotel.id,
        branchId: input.branch_id ?? null,
        role: input.role,
        displayName: input.display_name,
        loginName: input.login_name,
        passwordHash,
        createdByAdminId:
          actor.role === AccountRole.BRANCH_ADMIN ? actor.account_id : null,
        departmentId: input.department_id ?? null,
        status: AccountStatus.ACTIVE,
        capabilities: [],
      },
    });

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
      role?: string;
    } = {};

    if (this.policies.isPlatformAdmin(actor)) {
      if (query.hotel_id) where.hotelId = query.hotel_id;
      if (query.branch_id) where.branchId = query.branch_id;
    } else if (actor.role === AccountRole.HOTEL_OWNER) {
      where.hotelOwnerId = actor.hotel_owner_id ?? undefined;
      if (query.hotel_id) where.hotelId = query.hotel_id;
      if (query.branch_id) where.branchId = query.branch_id;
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

    if (query.role) where.role = query.role;

    const rows = await this.prisma.account.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return { items: rows.map((row) => this.accountDto(row)) };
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
