import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorMessage, useApi } from "../../client";
import { t } from "../../i18n";
import { roleLabel } from "../../labels";
import type { Session } from "../../session";
import type { OrgManagedAccount } from "./orgRules";
import { useOrgFeedback } from "./useOrgFeedback";

type ManagerOption = {
  id: string;
  display_name: string;
  branch_id: string;
  branch_display_name: string;
  managed_by_account_id: string | null;
  managed_by_display_name: string | null;
};

type VpOption = {
  id: string;
  display_name: string;
  login_name: string | null;
};

/**
 * 老板编辑副总 / 酒店经理：
 * - 副总：勾选负责的分店（=经理）
 * - 经理：选择归属哪位副总
 * 重置密码 / 重置账号 / 删除也放在本页。
 */
export function useOrgAccountEditor(
  session: Session,
  account: OrgManagedAccount,
  options: {
    onSaved: (message: string) => void;
    onClose: () => void;
    onDeleted: (message: string) => void;
    resetPassword: (row: OrgManagedAccount) => Promise<void>;
    resetCredentials: (row: OrgManagedAccount) => Promise<void>;
    removeAccount: (row: OrgManagedAccount) => Promise<boolean>;
  },
) {
  const api = useApi();
  const feedback = useOrgFeedback();
  const isVp = account.role === "hotel_vp";
  const isManager = account.role === "branch_admin";
  const [managers, setManagers] = useState<ManagerOption[]>([]);
  const [vps, setVps] = useState<VpOption[]>([]);
  const [selectedBranchIds, setSelectedBranchIds] = useState<string[]>([]);
  const [selectedVpId, setSelectedVpId] = useState<string>("");
  const [loaded, setLoaded] = useState(false);
  /** 只在首次拉数时写入勾选/归属，避免 effect 重跑把用户点选冲掉 */
  const selectionSeeded = useRef(false);
  const setError = feedback.setError;

  const reloadOptions = useCallback(async () => {
    if (!session.hotelId || session.role !== "hotel_owner") return;
    const data = await api<{ items: OrgManagedAccount[] }>("/v1/organization/accounts", {
      query: { hotel_id: session.hotelId },
    });
    const managerRows: ManagerOption[] = data.items
      .filter((item) => item.role === "branch_admin" && item.branch_id)
      .map((item) => ({
        id: item.id,
        display_name: item.display_name,
        branch_id: item.branch_id as string,
        branch_display_name: item.branch_display_name?.trim() || t("未命名分店"),
        managed_by_account_id: item.managed_by_account_id ?? null,
        managed_by_display_name: item.managed_by_display_name ?? null,
      }));
    setManagers(managerRows);
    setVps(
      data.items
        .filter((item) => item.role === "hotel_vp")
        .map((item) => ({
          id: item.id,
          display_name: item.display_name,
          login_name: item.login_name ?? null,
        })),
    );
    if (!selectionSeeded.current) {
      selectionSeeded.current = true;
      if (isVp) {
        setSelectedBranchIds(
          managerRows
            .filter((row) => row.managed_by_account_id === account.id)
            .map((row) => row.branch_id),
        );
      }
      if (isManager) {
        setSelectedVpId(account.managed_by_account_id ?? "");
      }
    }
    setLoaded(true);
  }, [api, session.hotelId, session.role, account.id, account.managed_by_account_id, isVp, isManager]);

  useEffect(() => {
    selectionSeeded.current = false;
    setLoaded(false);
    reloadOptions().catch((err: unknown) => setError(errorMessage(err, t("加载失败"))));
  }, [reloadOptions, setError]);

  const toggleBranch = useCallback((branchId: string) => {
    setSelectedBranchIds((prev) =>
      prev.includes(branchId) ? prev.filter((id) => id !== branchId) : [...prev, branchId],
    );
  }, []);

  const saveVpScope = useCallback(async () => {
    await feedback.run(async () => {
      await api(`/v1/organization/accounts/${account.id}/managed-branches`, {
        method: "PUT",
        body: { branch_ids: selectedBranchIds },
      });
      const text = t("已更新「{name}」负责的分店与经理", { name: account.display_name });
      options.onSaved(text);
      return text;
    }, t("保存失败"));
  }, [api, account.id, account.display_name, selectedBranchIds, feedback, options]);

  const saveManagerVp = useCallback(async () => {
    if (!account.branch_id) {
      feedback.setError(t("该经理没有分店归属，无法划给副总"));
      return;
    }
    await feedback.run(async () => {
      await api(`/v1/organization/branches/${account.branch_id}/managed-by`, {
        method: "PUT",
        body: { managed_by_account_id: selectedVpId.trim() || null },
      });
      const vpName = vps.find((item) => item.id === selectedVpId)?.display_name;
      const text = selectedVpId
        ? t("「{name}」已划归副总「{vp}」", { name: account.display_name, vp: vpName ?? selectedVpId })
        : t("「{name}」已取消副总归属", { name: account.display_name });
      options.onSaved(text);
      return text;
    }, t("保存失败"));
  }, [api, account, selectedVpId, vps, feedback, options]);

  const headline = useMemo(
    () => t("编辑 · {name} · {role}", { name: account.display_name, role: roleLabel(account.role) }),
    [account.display_name, account.role],
  );

  return {
    headline,
    subtitle: `${account.login_name ?? "—"} · ${account.status}${
      isManager && account.branch_display_name ? ` · ${account.branch_display_name}` : ""
    }`,
    isVp,
    isManager,
    loaded,
    managers,
    vps,
    selectedBranchIds,
    selectedVpId,
    setSelectedVpId,
    toggleBranch,
    saveVpScope,
    saveManagerVp,
    canResetPassword: Boolean(account.can_reset_password),
    canResetCredentials: Boolean(account.can_reset_credentials),
    canDelete: Boolean(account.can_delete),
    resetPassword: () => options.resetPassword(account),
    resetCredentials: () => options.resetCredentials(account),
    removeAccount: async () => {
      const ok = await options.removeAccount(account);
      if (ok) options.onDeleted(t("已删除 {name}", { name: account.display_name }));
    },
    close: options.onClose,
    busy: feedback.busy,
    message: feedback.message,
    error: feedback.error,
  };
}

export type OrgAccountEditorState = ReturnType<typeof useOrgAccountEditor>;
