import { z } from "zod";
import { idSchema } from "./common.js";
import { accountRoleSchema } from "./enums.js";

export const AuthPurpose = {
  OPS: "ops",
  HOTEL_OWNER: "hotel_owner",
  HOTEL_VP: "hotel_vp",
  BRANCH_ADMIN: "branch_admin",
  STAFF: "staff",
  FRONT_DESK: "front_desk",
  AI: "ai",
  GUEST: "guest",
} as const;

export const authPurposeSchema = z.enum([
  AuthPurpose.OPS,
  AuthPurpose.HOTEL_OWNER,
  AuthPurpose.HOTEL_VP,
  AuthPurpose.BRANCH_ADMIN,
  AuthPurpose.STAFF,
  AuthPurpose.FRONT_DESK,
  AuthPurpose.AI,
  AuthPurpose.GUEST,
]);

export const loginRequestSchema = z.object({
  /** Optional. Unified login omits this; the server derives purpose from the account role. */
  purpose: authPurposeSchema.optional(),
  login_name: z.string().min(1),
  password: z.string().min(1),
  /** System-assigned public hotel ID. Required for branch admin, staff, and AI login. */
  hotel_id: z.string().trim().min(1).max(128).optional(),
  /**
   * 登录入口。platform = 平台工作台（只允许系统管理员 / 运营 / 子运营）；
   * hotel = 酒店侧各端（只允许酒店老板、分店经理、前台、服务员、AI），默认值。
   * 两边的账号互相不能从对方入口登录。
   */
  client: z.enum(["hotel", "platform"]).optional(),
});

const optionalVerifyCode = z
  .union([z.string(), z.undefined(), z.null()])
  .transform((value) => {
    if (typeof value !== "string") return undefined;
    const text = value.trim();
    return text ? text : undefined;
  })
  .refine((value) => value === undefined || (value.length >= 4 && value.length <= 8), {
    message: "验证码格式不正确",
  });

export const registerRequestSchema = z.object({
  email: z.string().trim().email().max(128),
  phone_e164: z.string().trim().min(8).max(20),
  /** 选填。填了才会当场核验邮箱；不填可稍后在个人设置里绑定。 */
  email_code: optionalVerifyCode.optional(),
  /** 选填。填了才会当场核验手机；不填可稍后在个人设置里绑定。 */
  phone_code: optionalVerifyCode.optional(),
  password: z.string().min(6).max(72),
  /** Optional at registration; the owner can fill this later in account settings. */
  display_name: z.string().trim().max(64).optional(),
  /** Optional at registration; the owner can fill this later in account settings. */
  hotel_display_name: z.string().trim().max(64).optional(),
  /** Registration always creates a hotel owner. Other roles are rejected. */
  role: z.string().optional(),
  /** Kept so old clients get a clear error instead of a silent ignore. */
  login_name: z.string().trim().max(64).optional(),
});

export const verificationSendSchema = z.object({
  channel: z.enum(["email", "sms"]),
  target: z.string().trim().min(3).max(128),
  purpose: z.enum(["register", "login", "recover", "bind"]),
});

export const loginOtpRequestSchema = z.object({
  phone_e164: z.string().trim().min(8).max(20),
  code: z.string().trim().min(4).max(8),
  hotel_id: z.string().trim().min(1).max(128).optional(),
  client: z.enum(["hotel", "platform"]).optional(),
});

export const recoverStartSchema = z.object({
  channel: z.enum(["email", "sms"]),
  target: z.string().trim().min(3).max(128),
});

export const recoverConfirmSchema = z.object({
  channel: z.enum(["email", "sms"]),
  target: z.string().trim().min(3).max(128),
  code: z.string().trim().min(4).max(8),
  new_password: z.string().min(6).max(72),
});

export const refreshRequestSchema = z.object({
  refresh_token: z.string().min(1),
});

export const logoutRequestSchema = z.object({
  refresh_token: z.string().min(1).optional(),
});

export const changePasswordRequestSchema = z.object({
  current_password: z.string().min(1),
  new_password: z.string().min(6).max(72),
  /** Optional. Keep this refresh session; revoke other devices. */
  refresh_token: z.string().min(1).optional(),
});

/** 已登录账号核对登录密码（AI 退出等防误操作场景） */
export const verifyPasswordRequestSchema = z.object({
  password: z.string().min(1).max(72),
});

export const bindSendSchema = z.object({
  channel: z.enum(["email", "sms"]),
  target: z.string().trim().min(3).max(128),
});

export const bindEmailSchema = z.object({
  email: z.string().trim().email().max(128),
  code: z.string().trim().min(4).max(8),
});

export const bindPhoneSchema = z.object({
  phone_e164: z.string().trim().min(8).max(20),
  code: z.string().trim().min(4).max(8),
});

export const tokenPairSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  token_type: z.literal("Bearer"),
  expires_in: z.number().int().positive(),
});

export const authPrincipalSchema = z.object({
  account_id: idSchema,
  hotel_owner_id: idSchema.nullable(),
  hotel_id: idSchema.nullable(),
  branch_id: idSchema.nullable(),
  role: accountRoleSchema,
  purpose: authPurposeSchema,
  session_version: z.number().int().nonnegative(),
  capabilities: z.array(z.string()),
  /**
   * 副总当前管辖分店（每次鉴权从库热加载，移交后无需重新登录即生效）。
   * 其他角色为空数组。
   */
  managed_branch_ids: z.array(idSchema).default([]),
});

export const loginResponseSchema = z.object({
  tokens: tokenPairSchema,
  principal: authPrincipalSchema,
  account: z.object({
    id: idSchema,
    display_name: z.string(),
    role: accountRoleSchema,
    status: z.string(),
    /** 账号记下的界面语言；尚未选过时为 null */
    ui_locale: z.string().nullable().optional(),
  }),
});

export type LoginRequest = z.infer<typeof loginRequestSchema>;
export type RegisterRequest = z.infer<typeof registerRequestSchema>;
export type VerificationSendRequest = z.infer<typeof verificationSendSchema>;
export type LoginOtpRequest = z.infer<typeof loginOtpRequestSchema>;
export type RecoverStartRequest = z.infer<typeof recoverStartSchema>;
export type RecoverConfirmRequest = z.infer<typeof recoverConfirmSchema>;
export type RefreshRequest = z.infer<typeof refreshRequestSchema>;
export type LogoutRequest = z.infer<typeof logoutRequestSchema>;
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;
export type VerifyPasswordRequest = z.infer<typeof verifyPasswordRequestSchema>;
export type BindSendRequest = z.infer<typeof bindSendSchema>;
export type BindEmailRequest = z.infer<typeof bindEmailSchema>;
export type BindPhoneRequest = z.infer<typeof bindPhoneSchema>;
export type TokenPair = z.infer<typeof tokenPairSchema>;
export type AuthPrincipal = z.infer<typeof authPrincipalSchema>;
export type LoginResponse = z.infer<typeof loginResponseSchema>;
export type AuthPurpose = z.infer<typeof authPurposeSchema>;
