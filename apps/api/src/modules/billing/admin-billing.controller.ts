import { Body, Controller, Delete, Get, Param, Post, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { billingWhitelistAddSchema, parseContract } from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { PrismaService } from "../../prisma/prisma.service";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";

@Controller("v1/admin")
@UseGuards(AuthGuard)
export class AdminBillingController {
  constructor(private readonly prisma: PrismaService) {}

  @Get("test-whitelist")
  async list(@CurrentPrincipal() principal: AuthPrincipal) {
    this.assertSys(principal);
    const rows = await this.prisma.billingTestWhitelist.findMany({ orderBy: { createdAt: "desc" } });
    return {
      items: rows.map((row) => ({
        id: row.id,
        hotel_owner_id: row.hotelOwnerId,
        login_name: row.loginName,
        note: row.note,
        created_at: row.createdAt.toISOString(),
      })),
    };
  }

  @Post("test-whitelist")
  async add(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: unknown) {
    this.assertSys(principal);
    const input = parseContract(billingWhitelistAddSchema, body, "请填写要加入白名单的账号");
    const login = input.login_name.trim();
    const account = await this.prisma.account.findFirst({
      where: {
        role: AccountRole.HOTEL_OWNER,
        OR: [{ loginName: login }, { email: login.toLowerCase() }, { phoneE164: login }],
      },
    });
    if (!account) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "找不到这个酒店老板账号");
    }
    const row = await this.prisma.billingTestWhitelist.upsert({
      where: { hotelOwnerId: account.hotelOwnerId },
      create: {
        hotelOwnerId: account.hotelOwnerId,
        loginName: account.loginName ?? login,
        note: input.note ?? null,
        createdById: principal.account_id,
      },
      update: { note: input.note ?? null, loginName: account.loginName ?? login },
    });
    return { id: row.id, login_name: row.loginName, note: row.note };
  }

  @Delete("test-whitelist/:id")
  async remove(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    this.assertSys(principal);
    await this.prisma.billingTestWhitelist.delete({ where: { id } }).catch(() => {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "白名单记录不存在");
    });
    return { ok: true };
  }

  private assertSys(principal: AuthPrincipal) {
    if (principal.role !== AccountRole.SYSTEM_ADMIN) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只有系统管理员可以管理测试白名单");
    }
  }
}
