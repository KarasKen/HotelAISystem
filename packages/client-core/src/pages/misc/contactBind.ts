import { useCallback, useEffect, useState } from "react";
import { errorMessage, useApi } from "../../client";
import { t, tk } from "../../i18n";
import type { Session } from "../../session";

export type ContactBindState = {
  email: string;
  phone: string;
  emailCode: string;
  phoneCode: string;
  emailVerified: boolean;
  phoneVerified: boolean;
  currentEmail: string | null;
  currentPhone: string | null;
  busy: boolean;
  error: string | null;
  notice: string | null;
  setEmail: (value: string) => void;
  setPhone: (value: string) => void;
  setEmailCode: (value: string) => void;
  setPhoneCode: (value: string) => void;
  sendEmailCode: () => Promise<void>;
  sendPhoneCode: () => Promise<void>;
  bindEmail: () => Promise<void>;
  bindPhone: () => Promise<void>;
};

type ContactsResponse = {
  email?: string | null;
  email_verified?: boolean;
  phone_e164?: string | null;
  phone_verified?: boolean;
};

export const CONTACT_BIND_TITLE = tk("绑定手机和邮箱");
export const CONTACT_BIND_DESCRIPTION = tk(
  "绑定并验证后，可用于验证码登录、找回密码等安全功能。注册时如果没填验证码，可以在这里补上。",
);
export const CONTACT_BIND_OWNER_ONLY = tk("只有酒店老板可以绑定手机和邮箱。");

function applyContacts(
  res: ContactsResponse,
  setCurrentEmail: (value: string | null) => void,
  setCurrentPhone: (value: string | null) => void,
  setEmailVerified: (value: boolean) => void,
  setPhoneVerified: (value: boolean) => void,
  setEmail: (value: string) => void,
  setPhone: (value: string) => void,
) {
  const email = res.email ?? null;
  const phone = res.phone_e164 ?? null;
  setCurrentEmail(email);
  setCurrentPhone(phone);
  setEmailVerified(Boolean(res.email_verified));
  setPhoneVerified(Boolean(res.phone_verified));
  if (email) setEmail(email);
  if (phone) setPhone(phone);
}

/** 酒店老板个人设置：读取并绑定邮箱、手机 */
export function useContactBindPanel(session: Session): ContactBindState & { visible: boolean } {
  const api = useApi();
  const visible = session.kind !== "guest" && session.role === "hotel_owner";
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [phoneCode, setPhoneCode] = useState("");
  const [emailVerified, setEmailVerified] = useState(false);
  const [phoneVerified, setPhoneVerified] = useState(false);
  const [currentEmail, setCurrentEmail] = useState<string | null>(null);
  const [currentPhone, setCurrentPhone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!visible) return;
    const res = await api<ContactsResponse>("/v1/auth/contacts");
    applyContacts(res, setCurrentEmail, setCurrentPhone, setEmailVerified, setPhoneVerified, setEmail, setPhone);
  }, [api, visible]);

  useEffect(() => {
    void load().catch((err: unknown) => {
      setError(errorMessage(err, t("读取绑定信息失败")));
    });
  }, [load]);

  const sendEmailCode = useCallback(async () => {
    if (!email.trim()) {
      setError(t("请填写邮箱"));
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api("/v1/auth/bind/send", { method: "POST", body: { channel: "email", target: email.trim() } });
      setNotice(t("邮箱验证码已发送"));
    } catch (err) {
      setError(errorMessage(err, t("验证码发送失败")));
    } finally {
      setBusy(false);
    }
  }, [api, email]);

  const sendPhoneCode = useCallback(async () => {
    if (!phone.trim()) {
      setError(t("请填写带国家区号的手机号"));
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api("/v1/auth/bind/send", { method: "POST", body: { channel: "sms", target: phone.trim() } });
      setNotice(t("短信验证码已发送"));
    } catch (err) {
      setError(errorMessage(err, t("验证码发送失败")));
    } finally {
      setBusy(false);
    }
  }, [api, phone]);

  const bindEmail = useCallback(async () => {
    if (!email.trim() || !emailCode.trim()) {
      setError(t("请填写邮箱和邮箱验证码"));
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api<ContactsResponse>("/v1/auth/bind/email", {
        method: "POST",
        body: { email: email.trim(), code: emailCode.trim() },
      });
      applyContacts(res, setCurrentEmail, setCurrentPhone, setEmailVerified, setPhoneVerified, setEmail, setPhone);
      setEmailCode("");
      setNotice(t("邮箱已绑定"));
    } catch (err) {
      setError(errorMessage(err, t("绑定失败")));
    } finally {
      setBusy(false);
    }
  }, [api, email, emailCode]);

  const bindPhone = useCallback(async () => {
    if (!phone.trim() || !phoneCode.trim()) {
      setError(t("请填写手机号和短信验证码"));
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api<ContactsResponse>("/v1/auth/bind/phone", {
        method: "POST",
        body: { phone_e164: phone.trim(), code: phoneCode.trim() },
      });
      applyContacts(res, setCurrentEmail, setCurrentPhone, setEmailVerified, setPhoneVerified, setEmail, setPhone);
      setPhoneCode("");
      setNotice(t("手机号已绑定"));
    } catch (err) {
      setError(errorMessage(err, t("绑定失败")));
    } finally {
      setBusy(false);
    }
  }, [api, phone, phoneCode]);

  return {
    visible,
    email,
    phone,
    emailCode,
    phoneCode,
    emailVerified,
    phoneVerified,
    currentEmail,
    currentPhone,
    busy,
    error,
    notice,
    setEmail,
    setPhone,
    setEmailCode,
    setPhoneCode,
    sendEmailCode,
    sendPhoneCode,
    bindEmail,
    bindPhone,
  };
}
