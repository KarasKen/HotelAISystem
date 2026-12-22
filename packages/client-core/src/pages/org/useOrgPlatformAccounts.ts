import { useCallback, useEffect, useState } from "react";
import { errorMessage, useApi, usePlatform } from "../../client";
import { useDraftState } from "../../drafts";
import { t } from "../../i18n";
import { roleLabel } from "../../labels";
import type { Session } from "../../session";
import {
  orgCanCreatePlatformAccount,
  orgPlatformAccountsDescription,
  orgPlatformCreateRole,
  type OrgPlatformAccountRow,
} from "./orgRules";
import { useOrgFeedback } from "./useOrgFeedback";
import { usePasswordFields } from "./usePasswordFields";

export type OrgPlatformAccountRowView = {
  id: string;
  account: OrgPlatformAccountRow;
  name: string;
  loginName: string;
  roleText: string;
  statusText: string;
  canResetPassword: boolean;
  canResetLogin: boolean;
  canDelete: boolean;
  noActions: boolean;
};

/** 平台账号（运营 / 子运营）：列表 + 新建 + 重置密码 / 登录账号 + 删除 */
export function useOrgPlatformAccounts(session: Session) {
  const api = useApi();
  const platform = usePlatform();
  const feedback = useOrgFeedback();
  const { run, setError, setMessage } = feedback;

  const [items, setItems] = useState<OrgPlatformAccountRow[]>([]);
  // 新建平台账号的表单：切页再回来保留未提交内容
  const draftKey = `org-platform-create:${session.accountId}`;
  const [displayName, setDisplayName] = useDraftState(`${draftKey}:name`, "");
  const [loginName, setLoginName] = useDraftState(`${draftKey}:login`, "");
  const passwordFields = usePasswordFields(draftKey);

  const createRole = orgPlatformCreateRole(session);
  const canCreate = orgCanCreatePlatformAccount(session);
  const createRoleLabel = roleLabel(createRole);

  const reload = useCallback(async () => {
    try {
      const res = await api<{ items: OrgPlatformAccountRow[] }>("/v1/organization/platform-accounts");
      setItems(res.items);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, t("加载失败")));
    }
  }, [api, setError]);

  useEffect(() => {
    void reload();
  }, [reload, session.accountId]);

  const submit = useCallback(async () => {
    if (!displayName.trim() || !loginName.trim()) {
      setMessage(null);
      setError(t("请填写姓名和登录账号"));
      return;
    }
    const passwordError = passwordFields.validate();
    if (passwordError) {
      setMessage(null);
      setError(passwordError);
      return;
    }
    await run(async () => {
      await api("/v1/organization/platform-accounts", {
        method: "POST",
        body: {
          display_name: displayName.trim(),
          login_name: loginName.trim(),
          password: passwordFields.password,
          role: createRole,
        },
      });
      setDisplayName("");
      setLoginName("");
      passwordFields.clear();
      const text = createRole === "ops_admin" ? t("运营管理员已创建") : t("子运营管理员已创建");
      await reload();
      return text;
    }, t("创建失败"));
  }, [api, run, reload, setError, setMessage, displayName, loginName, passwordFields, createRole]);

  const resetPassword = useCallback(
    async (row: OrgPlatformAccountRow) => {
      const next = await platform.ui.prompt(
        t("为「{name}」设置新密码（至少 {n} 位）", { name: row.display_name, n: 6 }),
      );
      if (!next) return;
      await run(async () => {
        await api(`/v1/organization/platform-accounts/${row.id}/reset-password`, {
          method: "POST",
          body: { password: next },
        });
        const text = t("已重置 {name} 的密码", { name: row.display_name });
        await reload();
        return text;
      }, t("重置密码失败"));
    },
    [api, platform, run, reload],
  );

  const resetLogin = useCallback(
    async (row: OrgPlatformAccountRow) => {
      const next = await platform.ui.prompt(
        t("为「{name}」设置新的登录账号", { name: row.display_name }),
        row.login_name ?? "",
      );
      if (!next) return;
      await run(async () => {
        await api(`/v1/organization/platform-accounts/${row.id}/reset-login`, {
          method: "POST",
          body: { login_name: next.trim() },
        });
        const text = t("已重置 {name} 的登录账号", { name: row.display_name });
        await reload();
        return text;
      }, t("重置账号失败"));
    },
    [api, platform, run, reload],
  );

  const removeAccount = useCallback(
    async (row: OrgPlatformAccountRow) => {
      if (!(await platform.ui.confirm(t("确认删除「{name}」？", { name: row.display_name })))) return;
      await run(async () => {
        await api(`/v1/organization/platform-accounts/${row.id}`, { method: "DELETE" });
        const text = t("已删除 {name}", { name: row.display_name });
        await reload();
        return text;
      }, t("删除失败"));
    },
    [api, platform, run, reload],
  );

  const rows: OrgPlatformAccountRowView[] = items.map((item) => ({
    id: item.id,
    account: item,
    name: item.display_name,
    loginName: item.login_name ?? "—",
    roleText: roleLabel(item.role),
    statusText: item.status,
    canResetPassword: item.can_reset_password,
    canResetLogin: item.can_reset_login,
    canDelete: item.can_delete,
    noActions: !item.can_reset_password && !item.can_reset_login && !item.can_delete,
  }));

  return {
    title: t("平台账号"),
    description: orgPlatformAccountsDescription(session),
    canCreate,
    createTitle: t("新建{role}", { role: createRoleLabel }),
    createRoleLabel,
    displayName,
    setDisplayName,
    loginName,
    setLoginName,
    passwordFields,
    submit,
    rows,
    busy: feedback.busy,
    message: feedback.message,
    error: feedback.error,
    resetPassword,
    resetLogin,
    removeAccount,
  };
}

export type OrgPlatformAccountsState = ReturnType<typeof useOrgPlatformAccounts>;
