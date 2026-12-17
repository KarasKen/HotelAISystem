import { useCallback, useEffect, useMemo, useState } from "react";
import { useAvatarIcons } from "../../avatars";
import { errorMessage, useApi, usePlatform } from "../../client";
import { useDraftState } from "../../drafts";
import type { Session } from "../../session";
import {
  accountNeedsCascadeConfirm,
  filterManagedAccounts,
  groupAccountsByBranch,
  orgAccountListDescription,
  orgAccountListExtraNote,
  paginateAccounts,
  parseAccountPageInput,
  sortManagedAccounts,
  toAccountRowView,
  type AccountRowView,
  type OrgManagedAccount,
} from "./orgRules";
import { useOrgFeedback } from "./useOrgFeedback";

export type OrgAccountGroupView = {
  key: string;
  count: number;
  collapsed: boolean;
  rows: AccountRowView[];
};

export type UseOrgAccountListOptions = {
  /** 老板分店模式：只列该分店 */
  branchIdFilter?: string | undefined;
};

/** 酒店内账号列表：取数 + 搜索 / 排序 / 按分店分组折叠 / 分页 + 重置密码 / 重置账号 / 删除 */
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
      setError(errorMessage(err, "加载失败"));
    }
  }, [api, session.hotelId, branchIdFilter, setError]);

  useEffect(() => {
    void reload();
    // 账号切换也要重新拉
  }, [reload, session.accountId]);

  const setQuery = useCallback((value: string) => {
    setQueryState(value);
    setPage(1);
    setPageInput("1");
  }, []);

  const filtered = useMemo(
    () => sortManagedAccounts(filterManagedAccounts(items, query)),
    [items, query],
  );
  const pageInfo = paginateAccounts(filtered.length, page);
  const { totalPages, currentPage } = pageInfo;
  const pageItems = filtered.slice(pageInfo.start, pageInfo.end);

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
      groupAccountsByBranch(pageItems).map(([key, rows]) => ({
        key,
        count: rows.length,
        collapsed: collapsedMap[key] === true,
        rows: rows.map(toAccountRowView),
      })),
    [pageItems, collapsedMap],
  );

  /** 当前页账号头像（没有头像则界面显示文字头像） */
  const avatarUrlOf = useAvatarIcons(pageItems.map((item) => item.avatar_id ?? item.ai?.avatar_id));

  // 编辑 AI：同一时间只展开一个编辑器
  // 编辑状态也进草稿：切页回来，编辑器还开着、改了一半的内容也在
  const [editingId, setEditingId] = useDraftState<string | null>(
    `org-account-list:${session.accountId}:${branchIdFilter ?? "all"}:editing`,
    null,
  );
  const startEdit = useCallback((row: OrgManagedAccount) => setEditingId(row.id), []);
  const closeEdit = useCallback(() => setEditingId(null), []);
  const onEditSaved = useCallback(
    (text: string) => {
      setEditingId(null);
      setMessage(text);
      void reload();
    },
    [reload, setMessage],
  );

  const toggleGroup = useCallback((key: string) => {
    setCollapsedMap((prev) => ({ ...prev, [key]: !(prev[key] === true) }));
  }, []);

  const resetPassword = useCallback(
    async (row: OrgManagedAccount) => {
      const next = await platform.ui.prompt(`为「${row.display_name}」设置新密码（至少 6 位）`);
      if (!next) return;
      await run(async () => {
        await api(`/v1/organization/accounts/${row.id}/reset-password`, {
          method: "POST",
          body: { password: next },
        });
        const text = `已重置 ${row.display_name} 的密码`;
        await reload();
        return text;
      }, "重置密码失败");
    },
    [api, platform, run, reload],
  );

  const resetCredentials = useCallback(
    async (row: OrgManagedAccount) => {
      const login = await platform.ui.prompt(
        `为「${row.display_name}」设置新的登录账号`,
        row.login_name ?? "",
      );
      if (!login) return;
      const password = await platform.ui.prompt(`为「${row.display_name}」设置新密码（至少 6 位）`);
      if (!password) return;
      await run(async () => {
        await api(`/v1/organization/accounts/${row.id}/reset-credentials`, {
          method: "POST",
          body: { login_name: login.trim(), password },
        });
        const text = `已重置 ${row.display_name} 的登录账号和密码`;
        await reload();
        return text;
      }, "重置账号失败");
    },
    [api, platform, run, reload],
  );

  const removeAccount = useCallback(
    async (row: OrgManagedAccount) => {
      if (!(await platform.ui.confirm(`确认删除「${row.display_name}」？`))) return;
      if (!(await platform.ui.confirm(`再次确认：删除后不可恢复。确定删除「${row.display_name}」？`))) {
        return;
      }
      let confirmCascade = false;
      if (accountNeedsCascadeConfirm(row)) {
        const ok = await platform.ui.confirm(
          `最后确认：删除酒店经理「${row.display_name}」将同时删除其下所有服务员和 AI 账号。是否继续？`,
        );
        if (!ok) return;
        confirmCascade = true;
      }
      await run(async () => {
        const res = await api<{ cascaded_count?: number }>(
          `/v1/organization/accounts/${row.id}/delete`,
          { method: "POST", body: { confirm_cascade: confirmCascade } },
        );
        const text = res.cascaded_count
          ? `已删除 ${row.display_name}，并级联删除 ${res.cascaded_count} 个下级账号`
          : `已删除 ${row.display_name}`;
        await reload();
        return text;
      }, "删除失败");
    },
    [api, platform, run, reload],
  );

  return {
    title: "账号列表",
    description: orgAccountListDescription(Boolean(branchIdFilter)),
    extraNote: orgAccountListExtraNote(session),
    searchPlaceholder: "姓名 / 登录账号 / 分店 / 角色",
    emptyText: "没有匹配的账号",
    query,
    setQuery,
    groups,
    avatarUrlOf,
    totalCount: filtered.length,
    hasResults: filtered.length > 0,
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
    // 编辑 AI
    editingId,
    startEdit,
    closeEdit,
    onEditSaved,
  };
}

export type OrgAccountListState = ReturnType<typeof useOrgAccountList>;
