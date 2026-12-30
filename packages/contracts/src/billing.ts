import { z } from "zod";

export const billingPlanSchema = z.enum(["subscription", "payg", "hybrid"]);
export const paymentProviderSchema = z.enum(["mock", "card", "paypal", "alipay", "wechat"]);

export const billingPlanUpdateSchema = z.object({
  plan: billingPlanSchema,
  payg_enabled: z.boolean().optional(),
});

export const billingBindMethodSchema = z.object({
  provider: paymentProviderSchema,
  /** 通道返回的支付方式凭证；本地 mock 通道可填 mock_ok */
  provider_token: z.string().trim().min(1).max(256),
});

export const billingTopupSchema = z.object({
  amount_cents: z.number().int().positive().max(10_000_000),
});

export const billingWhitelistAddSchema = z.object({
  login_name: z.string().trim().min(1).max(128),
  note: z.string().trim().max(200).optional(),
});

export const appReleasePublishSchema = z.object({
  platform: z.enum(["web", "mobile", "pad", "desktop", "ios"]),
  version: z.string().trim().min(1).max(32),
  min_version: z.string().trim().min(1).max(32),
  force: z.boolean().optional(),
  notes: z.string().trim().max(500).optional(),
  bundle_url: z.string().trim().max(500).optional(),
  /** 从验证区选中的安装包。有值时不必再上传。 */
  verify_id: z.string().trim().min(1).max(64).optional(),
});

export const appBuildStartSchema = z.object({
  /** pc / windows 都打电脑安装包；android 打安卓包；ios 下阶段再打。 */
  target: z.enum(["pc", "windows", "android", "ios"]),
});

export const appBuildDismissSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

export type BillingPlan = z.infer<typeof billingPlanSchema>;
export type PaymentProviderId = z.infer<typeof paymentProviderSchema>;
