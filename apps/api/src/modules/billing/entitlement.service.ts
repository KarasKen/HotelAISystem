import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { PrismaService } from "../../prisma/prisma.service";

const PLATFORM_ROLES = new Set<string>([
  AccountRole.SYSTEM_ADMIN,
  AccountRole.OPS_ADMIN,
  AccountRole.SUB_OPS_ADMIN,
]);

export type EntitlementView = {
  allowed: boolean;
  reason: string | null;
  whitelisted: boolean;
  plan: string | null;
  status: string | null;
  wallet_cents: string;
  included_tokens: number;
  used_tokens: number;
  remaining_tokens: number;
  payg_enabled: boolean;
  has_payment_method: boolean;
};

@Injectable()
export class EntitlementService {
  constructor(private readonly prisma: PrismaService) {}

  async viewForHotel(hotelOwnerId: string, hotelId: string | null): Promise<EntitlementView> {
    const listed = await this.prisma.billingTestWhitelist.findUnique({ where: { hotelOwnerId } });
    const billing = await this.prisma.hotelBilling.findUnique({ where: { hotelOwnerId } });
    const finance = hotelId
      ? await this.prisma.hotelFinance.findUnique({ where: { hotelId } })
      : await this.prisma.hotelFinance.findUnique({ where: { hotelOwnerId } });
    const methods = await this.prisma.paymentMethod.count({
      where: { hotelOwnerId, status: "active" },
    });
    const wallet = finance?.moneyBalanceCents ?? 0n;
    if (listed) {
      return {
        allowed: true,
        reason: null,
        whitelisted: true,
        plan: billing?.plan ?? null,
        status: billing?.status ?? "whitelisted",
        wallet_cents: wallet.toString(),
        included_tokens: billing?.includedTokens ?? 0,
        used_tokens: billing?.usedTokens ?? 0,
        remaining_tokens: Math.max(0, (billing?.includedTokens ?? 0) - (billing?.usedTokens ?? 0)),
        payg_enabled: billing?.paygEnabled ?? false,
        has_payment_method: methods > 0,
      };
    }
    const decision = this.decide(billing, methods > 0, wallet);
    return {
      allowed: decision.allowed,
      reason: decision.reason,
      whitelisted: false,
      plan: billing?.plan ?? null,
      status: billing?.status ?? "inactive",
      wallet_cents: wallet.toString(),
      included_tokens: billing?.includedTokens ?? 0,
      used_tokens: billing?.usedTokens ?? 0,
      remaining_tokens: Math.max(0, (billing?.includedTokens ?? 0) - (billing?.usedTokens ?? 0)),
      payg_enabled: billing?.paygEnabled ?? false,
      has_payment_method: methods > 0,
    };
  }

  async assertHotel(hotelOwnerId: string | null | undefined, hotelId: string | null | undefined) {
    if (!hotelOwnerId) return;
    const view = await this.viewForHotel(hotelOwnerId, hotelId ?? null);
    if (!view.allowed) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, view.reason ?? "酒店尚未开通平台服务");
    }
  }

  async assertPrincipal(principal: AuthPrincipal) {
    if (PLATFORM_ROLES.has(principal.role)) return;
    await this.assertHotel(principal.hotel_owner_id, principal.hotel_id);
  }

  private decide(
    billing: {
      plan: string;
      status: string;
      includedTokens: number;
      usedTokens: number;
      paygEnabled: boolean;
      lastChargeStatus: string | null;
    } | null,
    hasMethod: boolean,
    wallet: bigint,
  ): { allowed: boolean; reason: string | null } {
    if (!hasMethod) return { allowed: false, reason: "请先绑定支付方式" };
    if (!billing || billing.status === "inactive") {
      return { allowed: false, reason: "请先开通订阅或按量付费" };
    }
    if (billing.status === "past_due" || billing.status === "suspended" || billing.lastChargeStatus === "failed") {
      return { allowed: false, reason: "扣款失败，平台服务已暂停" };
    }
    if (billing.status !== "active") {
      return { allowed: false, reason: "平台服务未开通" };
    }
    const remaining = billing.includedTokens - billing.usedTokens;
    const needsWallet = billing.plan === "payg" || (billing.plan === "hybrid" && remaining <= 0);
    if (billing.plan === "subscription" && remaining <= 0) {
      return { allowed: false, reason: "本月订阅流量已用完" };
    }
    if (needsWallet && wallet <= 0n) {
      return { allowed: false, reason: "账户余额不足" };
    }
    if (billing.plan === "hybrid" && remaining <= 0 && !billing.paygEnabled) {
      return { allowed: false, reason: "订阅流量已用完，且未开启按量收费" };
    }
    return { allowed: true, reason: null };
  }
}
