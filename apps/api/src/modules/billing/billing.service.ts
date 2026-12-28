import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import {
  billingBindMethodSchema,
  billingPlanUpdateSchema,
  billingTopupSchema,
  parseContract,
} from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { PrismaService } from "../../prisma/prisma.service";
import { EntitlementService } from "./entitlement.service";
import { listPaymentChannels, paymentAdapter, type PaymentProviderId } from "./payment-providers";

const PLAN_DEFAULTS = {
  subscription: { included: 1_000_000, fee: 9900, payg: false },
  payg: { included: 0, fee: 0, payg: true },
  hybrid: { included: 1_000_000, fee: 9900, payg: true },
} as const;

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlement: EntitlementService,
  ) {}

  plans() {
    return {
      trial: false,
      items: [
        {
          plan: "subscription",
          title: "订阅制",
          monthly_fee_cents: PLAN_DEFAULTS.subscription.fee,
          included_tokens: PLAN_DEFAULTS.subscription.included,
          payg_price_per_1k_cents: 2,
        },
        {
          plan: "payg",
          title: "按量收费",
          monthly_fee_cents: 0,
          included_tokens: 0,
          payg_price_per_1k_cents: 2,
        },
        {
          plan: "hybrid",
          title: "综合",
          monthly_fee_cents: PLAN_DEFAULTS.hybrid.fee,
          included_tokens: PLAN_DEFAULTS.hybrid.included,
          payg_price_per_1k_cents: 2,
        },
      ],
      channels: listPaymentChannels(),
    };
  }

  async status(actor: AuthPrincipal) {
    this.assertOwner(actor);
    await this.ensureBilling(actor.hotel_owner_id!, actor.hotel_id!);
    const entitlement = await this.entitlement.viewForHotel(actor.hotel_owner_id!, actor.hotel_id);
    const methods = await this.prisma.paymentMethod.findMany({
      where: { hotelOwnerId: actor.hotel_owner_id!, status: "active" },
      orderBy: { createdAt: "desc" },
    });
    const billing = await this.prisma.hotelBilling.findUnique({ where: { hotelOwnerId: actor.hotel_owner_id! } });
    return {
      ...entitlement,
      period_start: billing?.periodStart?.toISOString() ?? null,
      period_end: billing?.periodEnd?.toISOString() ?? null,
      last_charge_status: billing?.lastChargeStatus ?? null,
      last_charge_error: billing?.lastChargeError ?? null,
      methods: methods.map((row) => ({
        id: row.id,
        provider: row.provider,
        label: row.label,
        status: row.status,
      })),
      channels: listPaymentChannels(),
    };
  }

  async choosePlan(actor: AuthPrincipal, raw: unknown) {
    this.assertOwner(actor);
    const input = parseContract(billingPlanUpdateSchema, raw, "套餐信息不完整");
    const billing = await this.ensureBilling(actor.hotel_owner_id!, actor.hotel_id!);
    const defaults = PLAN_DEFAULTS[input.plan];
    const paygEnabled = input.plan === "payg" ? true : input.plan === "hybrid" ? Boolean(input.payg_enabled) : false;
    await this.prisma.hotelBilling.update({
      where: { id: billing.id },
      data: {
        plan: input.plan,
        includedTokens: defaults.included,
        subscriptionFeeCents: defaults.fee,
        paygEnabled,
      },
    });
    return this.status(actor);
  }

  async bindMethod(actor: AuthPrincipal, raw: unknown) {
    this.assertOwner(actor);
    const input = parseContract(billingBindMethodSchema, raw, "支付方式不完整");
    const adapter = paymentAdapter(input.provider as PaymentProviderId);
    const bound = await adapter.bind(input.provider_token);
    const row = await this.prisma.paymentMethod.create({
      data: {
        hotelOwnerId: actor.hotel_owner_id!,
        provider: input.provider,
        providerCustomerId: bound.providerCustomerId,
        providerMethodId: bound.providerMethodId,
        label: bound.label,
        status: "active",
      },
    });
    const billing = await this.ensureBilling(actor.hotel_owner_id!, actor.hotel_id!);
    if (!billing.defaultPaymentMethodId) {
      await this.prisma.hotelBilling.update({
        where: { id: billing.id },
        data: { defaultPaymentMethodId: row.id },
      });
    }
    return this.status(actor);
  }

  async activate(actor: AuthPrincipal) {
    this.assertOwner(actor);
    const billing = await this.ensureBilling(actor.hotel_owner_id!, actor.hotel_id!);
    const methods = await this.prisma.paymentMethod.count({
      where: { hotelOwnerId: actor.hotel_owner_id!, status: "active" },
    });
    if (methods === 0) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请先绑定支付方式");
    }
    if (billing.plan === "payg") {
      const finance = await this.prisma.hotelFinance.findUnique({ where: { hotelId: actor.hotel_id! } });
      if (!finance || finance.moneyBalanceCents <= 0n) {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "按量收费请先充值");
      }
      await this.prisma.hotelBilling.update({
        where: { id: billing.id },
        data: { status: "active", lastChargeStatus: "succeeded", lastChargeError: null, lastChargeAt: new Date() },
      });
      return this.status(actor);
    }
    await this.chargeOwner(actor.hotel_owner_id!, actor.hotel_id!, billing.subscriptionFeeCents, "subscription", `sub_${billing.id}_${monthKey()}`);
    const now = new Date();
    const end = new Date(now);
    end.setMonth(end.getMonth() + 1);
    await this.prisma.hotelBilling.update({
      where: { id: billing.id },
      data: {
        status: "active",
        usedTokens: 0,
        periodStart: now,
        periodEnd: end,
      },
    });
    return this.status(actor);
  }

  async topup(actor: AuthPrincipal, raw: unknown) {
    this.assertOwner(actor);
    const input = parseContract(billingTopupSchema, raw, "充值金额无效");
    await this.chargeOwner(
      actor.hotel_owner_id!,
      actor.hotel_id!,
      input.amount_cents,
      "topup",
      `topup_${actor.hotel_owner_id}_${Date.now()}`,
    );
    await this.prisma.hotelFinance.update({
      where: { hotelId: actor.hotel_id! },
      data: { moneyBalanceCents: { increment: BigInt(input.amount_cents) }, version: { increment: 1 } },
    });
    const billing = await this.ensureBilling(actor.hotel_owner_id!, actor.hotel_id!);
    if (billing.status !== "active") {
      await this.prisma.hotelBilling.update({
        where: { id: billing.id },
        data: { status: "active" },
      });
    }
    return this.status(actor);
  }

  async receipts(actor: AuthPrincipal) {
    this.assertOwner(actor);
    const rows = await this.prisma.billingReceipt.findMany({
      where: { hotelOwnerId: actor.hotel_owner_id! },
      orderBy: { issuedAt: "desc" },
      take: 50,
    });
    return {
      items: rows.map((row) => ({
        id: row.id,
        receipt_no: row.receiptNo,
        title: row.title,
        amount_cents: row.amountCents,
        currency: row.currency,
        email_to: row.emailTo,
        issued_at: row.issuedAt.toISOString(),
      })),
    };
  }

  async consumeUsage(hotelOwnerId: string | null | undefined, hotelId: string | null | undefined, tokens: number) {
    if (!hotelOwnerId || !hotelId || tokens <= 0) return;
    const listed = await this.prisma.billingTestWhitelist.findUnique({ where: { hotelOwnerId } });
    if (listed) return;
    const billing = await this.prisma.hotelBilling.findUnique({ where: { hotelOwnerId } });
    if (!billing || billing.status !== "active") {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "平台服务未开通");
    }
    const nextUsed = billing.usedTokens + tokens;
    if (billing.plan === "subscription") {
      if (nextUsed > billing.includedTokens) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "本月订阅流量已用完");
      }
      await this.prisma.hotelBilling.update({
        where: { id: billing.id },
        data: { usedTokens: nextUsed },
      });
      return;
    }
    const overage = billing.plan === "payg" ? tokens : Math.max(0, nextUsed - billing.includedTokens) - Math.max(0, billing.usedTokens - billing.includedTokens);
    if (overage > 0) {
      if (billing.plan === "hybrid" && !billing.paygEnabled) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "订阅流量已用完，且未开启按量收费");
      }
      const cents = Math.max(1, Math.ceil((overage / 1000) * billing.paygPricePer1kCents));
      await this.deductWalletOrCharge(hotelOwnerId, hotelId, cents);
    }
    await this.prisma.hotelBilling.update({
      where: { id: billing.id },
      data: { usedTokens: nextUsed },
    });
  }

  async renewDue() {
    const due = await this.prisma.hotelBilling.findMany({
      where: {
        status: "active",
        plan: { in: ["subscription", "hybrid"] },
        periodEnd: { lte: new Date() },
      },
      take: 50,
    });
    for (const billing of due) {
      try {
        await this.chargeOwner(
          billing.hotelOwnerId,
          billing.hotelId,
          billing.subscriptionFeeCents,
          "subscription",
          `sub_${billing.id}_${monthKey()}`,
        );
        const now = new Date();
        const end = new Date(now);
        end.setMonth(end.getMonth() + 1);
        await this.prisma.hotelBilling.update({
          where: { id: billing.id },
          data: { usedTokens: 0, periodStart: now, periodEnd: end, status: "active" },
        });
      } catch (err) {
        await this.prisma.hotelBilling.update({
          where: { id: billing.id },
          data: {
            status: "past_due",
            lastChargeStatus: "failed",
            lastChargeError: err instanceof Error ? err.message : "扣款失败",
            lastChargeAt: new Date(),
          },
        });
      }
    }
  }

  async ensureBilling(hotelOwnerId: string, hotelId: string) {
    const existing = await this.prisma.hotelBilling.findUnique({ where: { hotelOwnerId } });
    if (existing) return existing;
    return this.prisma.hotelBilling.create({
      data: {
        hotelOwnerId,
        hotelId,
        plan: "subscription",
        includedTokens: 1_000_000,
        subscriptionFeeCents: 9900,
      },
    });
  }

  private async deductWalletOrCharge(hotelOwnerId: string, hotelId: string, cents: number) {
    const finance = await this.prisma.hotelFinance.findUnique({ where: { hotelId } });
    if (finance && finance.moneyBalanceCents >= BigInt(cents)) {
      await this.prisma.hotelFinance.update({
        where: { hotelId },
        data: { moneyBalanceCents: { decrement: BigInt(cents) }, version: { increment: 1 } },
      });
      return;
    }
    try {
      await this.chargeOwner(hotelOwnerId, hotelId, Math.max(cents, 100), "payg", `payg_${hotelOwnerId}_${Date.now()}`);
      await this.prisma.hotelFinance.update({
        where: { hotelId },
        data: {
          moneyBalanceCents: { increment: BigInt(Math.max(cents, 100) - cents) },
          version: { increment: 1 },
        },
      });
    } catch (err) {
      await this.prisma.hotelBilling.updateMany({
        where: { hotelOwnerId },
        data: {
          status: "suspended",
          lastChargeStatus: "failed",
          lastChargeError: err instanceof Error ? err.message : "扣款失败",
          lastChargeAt: new Date(),
        },
      });
      throw err;
    }
  }

  private async chargeOwner(
    hotelOwnerId: string,
    hotelId: string,
    amountCents: number,
    kind: string,
    idempotencyKey: string,
  ) {
    const existing = await this.prisma.billingCharge.findUnique({ where: { idempotencyKey } });
    if (existing?.status === "succeeded") return existing;
    const billing = await this.ensureBilling(hotelOwnerId, hotelId);
    const method = billing.defaultPaymentMethodId
      ? await this.prisma.paymentMethod.findUnique({ where: { id: billing.defaultPaymentMethodId } })
      : await this.prisma.paymentMethod.findFirst({
          where: { hotelOwnerId, status: "active" },
          orderBy: { createdAt: "desc" },
        });
    if (!method || method.status !== "active") {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请先绑定支付方式");
    }
    const adapter = paymentAdapter(method.provider as PaymentProviderId);
    const result = await adapter.charge(method.providerMethodId ?? "", amountCents, idempotencyKey);
    const charge = await this.prisma.billingCharge.upsert({
      where: { idempotencyKey },
      create: {
        hotelOwnerId,
        hotelId,
        paymentMethodId: method.id,
        kind,
        amountCents,
        status: result.ok ? "succeeded" : "failed",
        idempotencyKey,
        providerRef: result.providerRef ?? null,
        failureReason: result.failureReason ?? null,
      },
      update: {
        status: result.ok ? "succeeded" : "failed",
        providerRef: result.providerRef ?? null,
        failureReason: result.failureReason ?? null,
      },
    });
    await this.prisma.hotelBilling.update({
      where: { id: billing.id },
      data: {
        lastChargeStatus: result.ok ? "succeeded" : "failed",
        lastChargeError: result.ok ? null : (result.failureReason ?? "扣款失败"),
        lastChargeAt: new Date(),
        status: result.ok ? billing.status : "past_due",
      },
    });
    if (!result.ok) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, result.failureReason ?? "扣款失败");
    }
    const owner = await this.prisma.account.findFirst({
      where: { hotelOwnerId, role: AccountRole.HOTEL_OWNER },
      select: { email: true },
    });
    const receiptNo = `R${Date.now()}${Math.floor(Math.random() * 1000)}`;
    await this.prisma.billingReceipt.create({
      data: {
        hotelOwnerId,
        hotelId,
        chargeId: charge.id,
        receiptNo,
        amountCents,
        title: kind === "subscription" ? "平台订阅费" : kind === "topup" ? "账户充值" : "按量费用",
        emailTo: owner?.email ?? null,
      },
    });
    return charge;
  }

  private assertOwner(actor: AuthPrincipal) {
    if (actor.role !== AccountRole.HOTEL_OWNER || !actor.hotel_owner_id || !actor.hotel_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只有酒店老板可以管理付费");
    }
  }
}

function monthKey() {
  const now = new Date();
  return `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}
