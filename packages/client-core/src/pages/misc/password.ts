import { useState } from "react";
import { errorMessage, useApi } from "../../client";
import { t, tk } from "../../i18n";
import { roleLabel } from "../../labels";
import type { Session } from "../../session";

export const CHANGE_PASSWORD_TITLE = tk("修改密码");
export const CHANGE_PASSWORD_DESCRIPTION = tk("请输入当前密码和新密码。修改成功后，其他设备需要重新登录。");
export const CHANGE_PASSWORD_GUEST_NOTICE = tk("旅客入住码登录没有登录密码，无需修改。");
export const CHANGE_PASSWORD_MIN_LENGTH = 6;

/** 个人设置顶部摘要：姓名 · 角色 */
export function personalSettingsSummary(session: Session): { title: string; subtitle: string } {
  return {
    title: t("个人设置"),
    subtitle: `${session.displayName} · ${roleLabel(session.role)}`,
  };
}

/** 纯校验：返回错误文案，通过则 null */
export function validateNewPassword(newPassword: string, confirmPassword: string): string | null {
  if (newPassword.length < CHANGE_PASSWORD_MIN_LENGTH) {
    return t("新密码至少 {n} 位", { n: CHANGE_PASSWORD_MIN_LENGTH });
  }
  if (newPassword !== confirmPassword) return t("两次输入的新密码不一致");
  return null;
}

export type ChangePasswordState = {
  /** 旅客没有登录密码：UI 只显示 guestNotice */
  isGuest: boolean;
  title: string;
  description: string;
  guestNotice: string;
  minLength: number;
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
  setCurrentPassword: (value: string) => void;
  setNewPassword: (value: string) => void;
  setConfirmPassword: (value: string) => void;
  error: string | null;
  message: string | null;
  busy: boolean;
  submit: () => Promise<void>;
};

/** 修改登录密码：校验、提交、成功后清空表单 */
export function useChangePasswordPanel(session: Session): ChangePasswordState {
  const api = useApi();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError(null);
    setMessage(null);
    const invalid = validateNewPassword(newPassword, confirmPassword);
    if (invalid) {
      setError(invalid);
      return;
    }
    setBusy(true);
    try {
      await api("/v1/auth/change-password", {
        method: "POST",
        body: {
          current_password: currentPassword,
          new_password: newPassword,
          ...(session.refreshToken ? { refresh_token: session.refreshToken } : {}),
        },
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setMessage(t("密码已更新。其他设备上的登录已失效，本机可继续使用。"));
    } catch (err) {
      setError(errorMessage(err, t("修改失败")));
    } finally {
      setBusy(false);
    }
  }

  return {
    isGuest: session.kind === "guest",
    title: t(CHANGE_PASSWORD_TITLE),
    description: t(CHANGE_PASSWORD_DESCRIPTION),
    guestNotice: t(CHANGE_PASSWORD_GUEST_NOTICE),
    minLength: CHANGE_PASSWORD_MIN_LENGTH,
    currentPassword,
    newPassword,
    confirmPassword,
    setCurrentPassword,
    setNewPassword,
    setConfirmPassword,
    error,
    message,
    busy,
    submit,
  };
}
