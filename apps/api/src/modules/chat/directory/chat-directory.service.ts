import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../../common/persistence/errors";
import { AccessPolicyService } from "../../access-control/access-policy.service";
import { PrismaService } from "../../../prisma/prisma.service";
import { isAccountOnline } from "../../auth/account-presence";

@Injectable()
export class ChatDirectoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: AccessPolicyService,
  ) {}

  async listContacts(actor: AuthPrincipal, query: { hotel_id?: string; branch_id?: string }) {
    const where: Record<string, unknown> = {};
    if (actor.role === AccountRole.HOTEL_OWNER) {
      where.hotelOwnerId = actor.hotel_owner_id;
      if (query.hotel_id) where.hotelId = query.hotel_id;
      if (query.branch_id) where.branchId = query.branch_id;
    } else if (actor.role === AccountRole.BRANCH_ADMIN) {
      where.branchId = actor.branch_id;
      where.createdByAdminId = actor.account_id;
    } else if (
      actor.role === AccountRole.STAFF ||
      actor.role === AccountRole.FRONT_DESK ||
      actor.role === AccountRole.AI
    ) {
      where.branchId = actor.branch_id;
    } else if (this.policies.isPlatformAdmin(actor)) {
      if (query.hotel_id) where.hotelId = query.hotel_id;
      if (query.branch_id) where.branchId = query.branch_id;
    } else {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cannot list contacts");
    }

    const rows = await this.prisma.contact.findMany({
      where,
      orderBy: [{ displayName: "asc" }],
      take: 500,
      include: { account: { select: { lastSeenAt: true } } },
    });

    return rows
      .filter((c) =>
        this.policies.canViewContact(actor, {
          id: c.id,
          hotel_owner_id: c.hotelOwnerId,
          hotel_id: c.hotelId,
          branch_id: c.branchId,
          role: c.role,
          account_id: c.accountId,
          ai_instance_id: c.aiInstanceId,
          created_by_admin_id: c.createdByAdminId,
        }).allowed,
      )
      .map((c) => ({
        contact_id: c.id,
        display_name: c.displayName,
        role: c.role,
        account_id: c.accountId,
        ai_instance_id: c.aiInstanceId,
        hotel_id: c.hotelId,
        branch_id: c.branchId,
        created_by_admin_id: c.createdByAdminId,
        online: isAccountOnline(c.account?.lastSeenAt),
      }));
  }
}
