import { useCallback, useEffect, useMemo, useState } from "react";
import { useAvatarIcons } from "../../avatars";
import { errorMessage, useApi, usePlatform } from "../../client";
import { useDraftState } from "../../drafts";
import { t } from "../../i18n";
import type { Session } from "../../session";
import {
  accountNeedsCascadeConfirm,
  buildAccountBranchFlatGroups,
  buildAccountManagerGroups,
  buildAccountOrgGroups,
  countGroupAccounts,
  filterManagedAccounts,
  orgAccountListDescription,
  orgAccountListExtraNote,
  paginateAccountGroups,
  parseAccountPageInput,
  toAccountRowView,
  type AccountRowView,
  type OrgManagedAccount,
} from "./orgRules";
import { useOrgFeedback } from "./useOrgFeedback";

export type OrgAccountChildGroupView = {
  key: string;
  title: string;
  count: number;
  collapsed: boolean;
  rows: AccountRowView[];
};

export type OrgAccountGroupView = {
  key: string;
  title: string;
  count: number;
  collapsed: boolean;
  rows: AccountRowView[];
  children: OrgAccountChildGroupView[];
};

export type UseOrgAccountListOptions = {
  /** 老板分店模式：只列该分店 */
  branchIdFilter?: string | undefined;
};

/** 酒店内账号列表：取数 + 搜索 / 副总层级分组折叠 / 整组装页 + 重置密码 / 重置账号 / 删除 */
export function useOrgAccountList(session: Session, options: UseOrgAccountListOptions = {}) {
  const api = useApi();
  const platform = usePlatform();
  const branchIdFilter = options.branchIdFilter;
  const feedback = useOrgFeedback();
  const { run, setError, setMessage } = feedback;

  const [items, setItems] = useState<OrgManagedAccount[]>([]);
  const [query, setQueryState] = useState("");
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>({});

  const reload = useCallback(async () => {
    try {
      const data = await api<{ items: OrgManagedAccount[] }>("/v1/organization/accounts", {
        query: {
          hotel_id: session.hotelId,
          ...(branchIdFilter ? { branch_id: branchIdFilter } : {}),
        },
      });
      setItems(data.items);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, t("加载失败")));
    }
  }, [api, session.hotelId, branchIdFilter, setError]);

  useEffect(() => {
    void reload();
    const timer = setInterval(() => void reload(), 8000);
    return () => clearInterval(timer);
    // 账号切换也要重新拉
  }, [reload, session.accountId]);

  const setQuery = useCallback((value: string) => {
    setQueryState(value);
    setPage(1);
    setPageInput("1");
  }, []);

  const filtered = useMemo(() => filterManagedAccounts(items, query), [items, query]);
  const allGroups = useMemo(() => {
    if (session.role === "branch_admin") {
      const branchName = filtered[0]?.branch_display_name ?? null;
      return buildAccountManagerGroups(filtered, {
        displayName: session.displayName,
        branchName,
      });
    }
    if (branchIdFilter) return buildAccountBranchFlatGroups(filtered);
    return buildAccountOrgGroups(filtered);
  }, [filtered, branchIdFilter, session.role, session.displayName]);
  const pageInfo = useMemo(() => paginateAccountGroups(allGroups, page), [allGroups, page]);
  const { totalPages, currentPage, totalCount, pageGroups } = pageInfo;

  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  const goToPage = useCallback(
    (raw: string) => {
      const next = parseAccountPageInput(raw, totalPages);
      if (next === null) {
        setPageInput(String(currentPage));
        return;
      }
      setPage(next);
      setPageInput(String(next));
    },
    [totalPages, currentPage],
  );

  const groups: OrgAccountGroupView[] = useMemo(
    () =>
      pageGroups.map((group) => ({
        key: group.key,
        title: group.title,
        count: countGroupAccounts(group),
        collapsed: collapsedMap[group.key] === true,
        rows: group.accounts.map(toAccountRowView),
        children: group.children.map((child) => ({
          key: child.key,
          title: child.title,
          count: child.accounts.length,
          collapsed: collapsedMap[child.key] === true,
          rows: child.accounts.map(toAccountRowView),
        })),
      })),
    [pageGroups, collapsedMap],
  );

  const pageAvatarIds = useMemo(() => {
    const ids: Array<string | null | undefined> = [];
    for (const group of pageGroups) {
      for (const item of group.accounts) ids.push(item.avatar_id ?? item.ai?.avatar_id);
      for (const child of group.children) {
        for (const item of child.accounts) ids.push(item.avatar_id ?? item.ai?.avatar_id);
      }
    }
    return ids;
  }, [pageGroups]);

  /** 当前页账号头像（没有头像则界面显示文字头像） */
  const avatarUrlOf = useAvatarIcons(pageAvatarIds);

  // 编辑：同一时间只开一个（AI 内联 / 副总经理二级页）
  const [editingId, setEditingId] = useDraftState<string | null>(
    `org-account-list:${session.accountId}:${branchIdFilter ?? "all"}:editing`,
    null,
  );
  const editingAccount = useMemo(
    () => items.find((item) => item.id === editingId) ?? null,
    [items, editingId],
  );
  const startEdit = useCallback((row: OrgManagedAccount) => setEditingId(row.id), [setEditingId]);
  const closeEdit = useCallback(() => setEditingId(null), [setEditingId]);
  const onEditSaved = useCallback(
    (text: string) => {
      setEditingId(null);
      setMessage(text);
      void reload();
    },
    [reload, setMessage, setEditingId],
  );

  const toggleGroup = useCallback((key: string) => {
    setCollapsedMap((prev) => ({ ...prev, [key]: !(prev[key] === true) }));
  }, []);

  const resetPassword = useCallback(
    async (row: OrgManagedAccount) => {
      const next = await platform.ui.prompt(
        t("为「{name}」设置新密码（至少 {n} 位）", { name: row.display_name, n: 6 }),
      );
      if (!next) return;
      await run(async () => {
        await api(`/v1/organization/accounts/${row.id}/reset-password`, {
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

  const resetCredentials = useCallback(
    async (row: OrgManagedAccount) => {
      const login = await platform.ui.prompt(
        t("为「{name}」设置新的登录账号", { name: row.display_name }),
        row.login_name ?? "",
      );
      if (!login) return;
      const password = await platform.ui.prompt(
        t("为「{name}」设置新密码（至少 {n} 位）", { name: row.display_name, n: 6 }),
      );
      if (!password) return;
      await run(async () => {
        await api(`/v1/organization/accounts/${row.id}/reset-credentials`, {
          method: "POST",
          body: { login_name: login.trim(), password },
        });
        const text = t("已重置 {name} 的登录账号和密码", { name: row.display_name });
        await reload();
        return text;
      }, t("重置账号失败"));
    },
    [api, platform, run, reload],
  );

  const removeAccount = useCallback(
    async (row: OrgManagedAccount): Promise<boolean> => {
      if (!(await platform.ui.confirm(t("确认删除「{name}」？", { name: row.display_name })))) return false;
      if (
        !(await platform.ui.confirm(
          t("再次确认：删除后不可恢复。确定删除「{name}」？", { name: row.display_name }),
        ))
      ) {
        return false;
      }
      let confirmCascade = false;
      if (accountNeedsCascadeConfirm(row)) {
        const label = row.role === "hotel_vp" ? t("副总") : t("酒店经理");
        const ok = await platform.ui.confirm(
          t("最后确认：删除{role}「{name}」将同时删除其下相关账号。是否继续？", {
            role: label,
            name: row.display_name,
          }),
        );
        if (!ok) return false;
        confirmCascade = true;
      }
      let ok = false;
      await run(async () => {
        const res = await api<{ cascaded_count?: number }>(
          `/v1/organization/accounts/${row.id}/delete`,
          { method: "POST", body: { confirm_cascade: confirmCascade } },
        );
        const text = res.cascaded_count
          ? t("已删除 {name}，并级联删除 {n} 个下级账号", { name: row.display_name, n: res.cascaded_count })
          : t("已删除 {name}", { name: row.display_name });
        await reload();
        ok = true;
        return text;
      }, t("删除失败"));
      return ok;
    },
    [api, platform, run, reload],
  );

  return {
    title: t("账号列表"),
    description: orgAccountListDescription(session, Boolean(branchIdFilter)),
    extraNote: orgAccountListExtraNote(session),
    searchPlaceholder: t("姓名 / 登录账号 / 分店 / 角色"),
    emptyText: t("没有匹配的账号"),
    query,
    setQuery,
    groups,
    avatarUrlOf,
    totalCount,
    hasResults: totalCount > 0,
    toggleGroup,
    // 分页
    currentPage,
    totalPages,
    pageInput,
    setPageInput,
    goToPage,
    prevPage: () => setPage(Math.max(1, currentPage - 1)),
    nextPage: () => setPage(Math.min(totalPages, currentPage + 1)),
    canPrev: currentPage > 1,
    canNext: currentPage < totalPages,
    // 操作
    busy: feedback.busy,
    message: feedback.message,
    error: feedback.error,
    reload,
    resetPassword,
    resetCredentials,
    removeAccount,
    // 编辑
    editingId,
    editingAccount,
    startEdit,
    closeEdit,
    onEditSaved,
  };
}

export type OrgAccountListState = ReturnType<typeof useOrgAccountList>;
