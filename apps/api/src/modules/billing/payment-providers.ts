import { ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";

export type PaymentProviderId = "mock" | "card" | "paypal" | "alipay" | "wechat";

export type BoundMethod = {
  providerCustomerId: string;
  providerMethodId: string;
  label: string;
};

export type ChargeResult = {
  ok: boolean;
  providerRef?: string;
  failureReason?: string;
};

export interface PaymentAdapter {
  id: PaymentProviderId;
  ready(): boolean;
  bind(token: string): Promise<BoundMethod>;
  charge(methodId: string, amountCents: number, idempotencyKey: string): Promise<ChargeResult>;
}

class MockAdapter implements PaymentAdapter {
  id = "mock" as const;
  ready() {
    return process.env.NODE_ENV !== "production" || process.env.BILLING_MOCK === "1";
  }
  async bind(token: string): Promise<BoundMethod> {
    if (!this.ready()) {
      throw new PersistenceError(ErrorReasonCode.DEPENDENCY_UNAVAILABLE, "本地模拟支付未开启");
    }
    if (token !== "mock_ok" && token !== "mock_fail") {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "模拟支付凭证无效");
    }
    return {
      providerCustomerId: "mock_cus",
      providerMethodId: token,
      label: token === "mock_fail" ? "模拟失败卡" : "模拟支付方式",
    };
  }
  async charge(methodId: string, _amountCents: number, idempotencyKey: string): Promise<ChargeResult> {
    if (methodId === "mock_fail") {
      return { ok: false, failureReason: "模拟扣款失败" };
    }
    return { ok: true, providerRef: `mock_${idempotencyKey}` };
  }
}

class ReservedAdapter implements PaymentAdapter {
  constructor(
    readonly id: PaymentProviderId,
    private readonly envKeys: string[],
    private readonly title: string,
  ) {}
  ready() {
    return this.envKeys.every((key) => Boolean(process.env[key]?.trim()));
  }
  async bind(_token: string): Promise<BoundMethod> {
    throw new PersistenceError(
      ErrorReasonCode.DEPENDENCY_UNAVAILABLE,
      `${this.title}收款账户尚未开通，接口已预留`,
    );
  }
  async charge(): Promise<ChargeResult> {
    return { ok: false, failureReason: `${this.title}收款账户尚未开通` };
  }
}

const ADAPTERS: Record<PaymentProviderId, PaymentAdapter> = {
  mock: new MockAdapter(),
  card: new ReservedAdapter("card", ["STRIPE_SECRET_KEY"], "信用卡"),
  paypal: new ReservedAdapter("paypal", ["PAYPAL_CLIENT_ID", "PAYPAL_CLIENT_SECRET"], "PayPal"),
  alipay: new ReservedAdapter("alipay", ["ALIPAY_APP_ID", "ALIPAY_PRIVATE_KEY"], "支付宝"),
  wechat: new ReservedAdapter("wechat", ["WECHAT_PAY_MCH_ID", "WECHAT_PAY_API_KEY"], "微信支付"),
};

export function paymentAdapter(id: PaymentProviderId): PaymentAdapter {
  return ADAPTERS[id];
}

export function listPaymentChannels() {
  return (Object.keys(ADAPTERS) as PaymentProviderId[]).map((id) => ({
    provider: id,
    ready: ADAPTERS[id].ready(),
  }));
}
