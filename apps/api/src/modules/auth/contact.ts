import { ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const E164 = /^\+[1-9]\d{7,14}$/;

export function normalizeEmail(raw: string): string {
  const email = raw.trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 128) {
    throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请填写有效的国际邮箱");
  }
  return email;
}

/** 国际手机号统一成 E.164。允许中间空格，必须带国家区号。 */
export function normalizePhone(raw: string): string {
  const phone = raw.trim().replace(/[\s()-]/g, "");
  if (!E164.test(phone)) {
    throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请填写带国家区号的手机号，例如 +14155552671");
  }
  return phone;
}
