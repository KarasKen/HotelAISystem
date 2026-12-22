import { useCallback, useState } from "react";
import { useDraftState } from "../../drafts";
import { t } from "../../i18n";
import { orgPasswordError } from "./orgRules";

/**
 * 「设置初始密码」表单：密码 + 确认密码 + 显示/隐藏。
 * 密码和确认密码跟表单一起做内存草稿（切页不丢、退出登录清空）；显示/隐藏默认隐藏，不缓存。
 */
export function usePasswordFields(draftKey: string) {
  const [password, setPassword] = useDraftState(`${draftKey}:password`, "");
  const [confirmPassword, setConfirmPassword] = useDraftState(`${draftKey}:password-confirm`, "");
  const [visible, setVisible] = useState(false);

  const toggleVisible = useCallback(() => setVisible((prev) => !prev), []);
  const clear = useCallback(() => {
    setPassword("");
    setConfirmPassword("");
    setVisible(false);
  }, [setPassword, setConfirmPassword]);

  return {
    password,
    setPassword,
    confirmPassword,
    setConfirmPassword,
    visible,
    toggleVisible,
    toggleLabel: visible ? t("隐藏密码") : t("显示密码"),
    /** 提交前校验：长度 + 两次一致；通过返回 null */
    validate: () => orgPasswordError(password, confirmPassword),
    /** 输入中的即时提示：确认框已有内容且与密码不一致 */
    liveHint:
      confirmPassword.length > 0 && password !== confirmPassword ? t("两次输入的密码不一致") : null,
    clear,
  };
}

export type PasswordFieldsState = ReturnType<typeof usePasswordFields>;
