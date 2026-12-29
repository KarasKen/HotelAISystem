import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { api } from "../../lib/client";

type HotelAccountRow = {
  id: string;
  display_name: string;
  login_name: string | null;
  role: string;
  status: string;
  hotel_owner_id: string;
  hotel_id: string | null;
  branch_id: string | null;
  created_by_admin_id: string | null;
  hotel_display_name: string | null;
  public_hotel_id: string | null;
  branch_display_name: string | null;
  owner_org_display_name: string | null;
  can_reset_password?: boolean;
  can_delete?: boolean;
  cascade_delete?: boolean;
};

const HOTEL_ROLE_LABEL: Record<string, string> = {
  hotel_owner: "酒店老板",
  branch_admin: "酒店经理",
  staff: "服务员",
  ai: "客房 AI",
};

const ROLE_RANK: Record<string, number> = {
  hotel_owner: 0,
  branch_admin: 1,
  staff: 2,
  ai: 3,
};

const HOTEL_PAGE_SIZE = 8;

type ManagerNode = {
  manager: HotelAccountRow;
  subordinates: HotelAccountRow[];
};

type BranchGroup = {
  key: string;
  title: string;
  managers: ManagerNode[];
  loose: HotelAccountRow[];
  all: HotelAccountRow[];
};

type HotelGroup = {
  key: string;
  title: string;
  hotelIdLabel: string;
  owners: HotelAccountRow[];
  branches: BranchGroup[];
  memberCount: number;
};

function groupKeyOf(item: HotelAccountRow): string {
  return item.hotel_id || item.public_hotel_id || item.hotel_owner_id || item.id;
}

function groupTitleOf(item: HotelAccountRow): string {
  return item.hotel_display_name || item.owner_org_display_name || "未命名酒店";
}

function hotelIdLabelOf(item: HotelAccountRow): string {
  return item.public_hotel_id ? item.public_hotel_id.toUpperCase() : "—";
}

function branchKeyOf(item: HotelAccountRow): string {
  return item.branch_id || item.branch_display_name?.trim() || "__no_branch__";
}

function branchTitleOf(item: HotelAccountRow): string {
  return item.branch_display_name?.trim() || "未分店 / 酒店本部";
}

function matchesQuery(item: HotelAccountRow, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [
    item.display_name,
    item.login_name ?? "",
    HOTEL_ROLE_LABEL[item.role] ?? item.role,
    item.hotel_display_name ?? "",
    item.owner_org_display_name ?? "",
    item.public_hotel_id ?? "",
    item.branch_display_name ?? "",
    item.status,
  ]
    .join(" ")
    .toLowerCase()
    .includes(q);
}

function sortAccounts(rows: HotelAccountRow[]): HotelAccountRow[] {
  return rows.slice().sort((a, b) => {
    const ra = ROLE_RANK[a.role] ?? 9;
    const rb = ROLE_RANK[b.role] ?? 9;
    if (ra !== rb) return ra - rb;
    return a.display_name.localeCompare(b.display_name, "zh-CN");
  });
}

function buildBranchGroups(members: HotelAccountRow[]): BranchGroup[] {
  const map = new Map<string, HotelAccountRow[]>();
  for (const item of members) {
    const key = branchKeyOf(item);
    const list = map.get(key) ?? [];
    list.push(item);
    map.set(key, list);
  }
  const branches: BranchGroup[] = [];
  for (const [key, rows] of map.entries()) {
    const sorted = sortAccounts(rows);
    const managers = sorted.filter((row) => row.role === "branch_admin");
    const others = sorted.filter((row) => row.role !== "branch_admin");
    const used = new Set<string>();
    const managerNodes: ManagerNode[] = managers.map((manager) => {
      const subordinates = others.filter((row) => row.created_by_admin_id === manager.id);
      for (const row of subordinates) used.add(row.id);
      return { manager, subordinates: sortAccounts(subordinates) };
    });
    const loose = others.filter((row) => !used.has(row.id));
    branches.push({
      key,
      title: branchTitleOf(rows[0]!),
      managers: managerNodes,
      loose: sortAccounts(loose),
      all: sorted,
    });
  }
  branches.sort((a, b) => {
    if (a.key === "__no_branch__") return 1;
    if (b.key === "__no_branch__") return -1;
    return a.title.localeCompare(b.title, "zh-CN");
  });
  return branches;
}

export function HotelAccountsPage() {
  const [items, setItems] = useState<HotelAccountRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [expandedHotels, setExpandedHotels] = useState<Record<string, boolean>>({});
  const [expandedBranches, setExpandedBranches] = useState<Record<string, boolean>>({});
  const [expandedManagers, setExpandedManagers] = useState<Record<string, boolean>>({});

  async function reload() {
    setLoading(true);
    try {
      const res = await api.request<{ items: HotelAccountRow[] }>(
        "GET",
        "/v1/organization/hotel-accounts",
      );
      setItems(Array.isArray(res.items) ? res.items : []);
      setError(null);
    } catch (err) {
      setItems([]);
      setError(err instanceof Error ? err.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  useEffect(() => {
    setPage(1);
    setPageInput("1");
  }, [query]);

  const groups = useMemo(() => {
    const map = new Map<string, { meta: HotelGroup; members: HotelAccountRow[] }>();
    for (const item of items) {
      if (!matchesQuery(item, query)) continue;
      const key = groupKeyOf(item);
      if (!map.has(key)) {
        map.set(key, {
          meta: {
            key,
            title: groupTitleOf(item),
            hotelIdLabel: hotelIdLabelOf(item),
            owners: [],
            branches: [],
            memberCount: 0,
          },
          members: [],
        });
      }
      const bucket = map.get(key)!;
      if (item.role === "hotel_owner") bucket.meta.owners.push(item);
      else bucket.members.push(item);
      if (!bucket.meta.title || bucket.meta.title === "未命名酒店") {
        bucket.meta.title = groupTitleOf(item);
      }
      if (bucket.meta.hotelIdLabel === "—") {
        bucket.meta.hotelIdLabel = hotelIdLabelOf(item);
      }
    }
    const list: HotelGroup[] = [...map.values()].map(({ meta, members }) => ({
      ...meta,
      owners: sortAccounts(meta.owners),
      branches: buildBranchGroups(members),
      memberCount: members.length,
    }));
    list.sort((a, b) => a.title.localeCompare(b.title, "zh-CN"));
    return list;
  }, [items, query]);

  const totalPages = Math.max(1, Math.ceil(groups.length / HOTEL_PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageGroups = groups.slice(
    (currentPage - 1) * HOTEL_PAGE_SIZE,
    currentPage * HOTEL_PAGE_SIZE,
  );

  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  function goToPage(raw: string) {
    const parsed = Number.parseInt(raw.trim(), 10);
    if (!Number.isFinite(parsed)) {
      setPageInput(String(currentPage));
      return;
    }
    const next = Math.min(totalPages, Math.max(1, parsed));
    setPage(next);
    setPageInput(String(next));
  }

  useEffect(() => {
    if (!query.trim()) return;
    setExpandedHotels((prev) => {
      const next = { ...prev };
      for (const group of groups) {
        if (group.memberCount > 0) next[group.key] = true;
      }
      return next;
    });
    setExpandedBranches((prev) => {
      const next = { ...prev };
      for (const group of groups) {
        for (const branch of group.branches) {
          const hit = branch.all.some((item) => matchesQuery(item, query));
          if (hit) next[`${group.key}::${branch.key}`] = true;
        }
      }
      return next;
    });
    setExpandedManagers((prev) => {
      const next = { ...prev };
      for (const group of groups) {
        for (const branch of group.branches) {
          for (const node of branch.managers) {
            const hit =
              matchesQuery(node.manager, query) ||
              node.subordinates.some((item) => matchesQuery(item, query));
            if (hit && node.subordinates.length > 0) {
              next[`${group.key}::${branch.key}::${node.manager.id}`] = true;
            }
          }
        }
      }
      return next;
    });
  }, [query, groups]);

  async function resetPassword(row: HotelAccountRow) {
    const next = window.prompt(`为「${row.display_name}」设置新密码（至少 6 位）`);
    if (!next) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      await api.request("POST", `/v1/organization/accounts/${row.id}/reset-password`, {
        body: { password: next },
      });
      setMessage(`已重置 ${row.display_name} 的密码`);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "重置密码失败");
    } finally {
      setBusy(false);
    }
  }

  async function removeAccount(row: HotelAccountRow) {
    if (!window.confirm(`确认删除「${row.display_name}」？`)) return;
    if (!window.confirm(`再次确认：删除后不可恢复。确定删除「${row.display_name}」？`)) return;
    let confirmCascade = false;
    if (row.role === "hotel_owner" || row.cascade_delete) {
      const tip =
        row.role === "hotel_owner"
          ? `最后确认：删除酒店老板「${row.display_name}」将同时删除该酒店下全部经理、服务员和 AI 账号。是否继续？`
          : `最后确认：删除酒店经理「${row.display_name}」将同时删除其下所有服务员和 AI 账号。是否继续？`;
      if (!window.confirm(tip)) return;
      confirmCascade = true;
    }
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const res = await api.request<{ cascaded_count?: number }>(
        "POST",
        `/v1/organization/accounts/${row.id}/delete`,
        {
          body: { confirm_cascade: confirmCascade },
        },
      );
      setMessage(
        res.cascaded_count
          ? `已删除 ${row.display_name}，并级联删除 ${res.cascaded_count} 个账号`
          : `已删除 ${row.display_name}`,
      );
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
    } finally {
      setBusy(false);
    }
  }

  function toggle(
    setter: Dispatch<SetStateAction<Record<string, boolean>>>,
    key: string,
    current: boolean,
  ) {
    setter((prev) => ({ ...prev, [key]: !current }));
  }

  function renderRow(item: HotelAccountRow, depth: 0 | 1 | 2 | 3) {
    return (
      <div key={item.id} className={`hotel-account-row depth-${depth}`}>
        <div className="hotel-account-main">
          <span className="account-avatar">{item.display_name.trim().slice(0, 1) || "账"}</span>
          <div>
            <strong>
              {item.display_name} · {HOTEL_ROLE_LABEL[item.role] ?? item.role}
            </strong>
            <p className="muted">
              {item.login_name ?? "—"} · {item.status}
            </p>
          </div>
        </div>
        <div className="action-strip">
          {item.can_reset_password ? (
            <button
              type="button"
              className="action-chip"
              disabled={busy}
              onClick={() => void resetPassword(item)}
            >
              重置密码
            </button>
          ) : null}
          {item.can_delete ? (
            <button
              type="button"
              className="action-chip danger"
              disabled={busy}
              onClick={() => void removeAccount(item)}
            >
              删除
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <section className="panel">
      <h2>酒店账号</h2>
      <p className="muted">
        按酒店 → 分店 → 经理层级展示。默认只显示酒店老板；展开后可见分店，分店与经理均可再收起。总运营可重置密码或删除。
      </p>
      <label>
        搜索
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="姓名 / 登录账号 / 酒店 / 分店 / 角色"
        />
      </label>
      {error ? <p className="error">{error}</p> : null}
      {message ? <p className="muted">{message}</p> : null}
      {loading ? <p className="muted">加载中…</p> : null}
      <div className="account-groups">
        {pageGroups.map((group) => {
          const hotelOpen = expandedHotels[group.key] === true;
          return (
            <div key={group.key} className="account-group">
              <button
                type="button"
                className="account-group-head"
                onClick={() => toggle(setExpandedHotels, group.key, hotelOpen)}
              >
                <strong>
                  {hotelOpen ? "▾" : "▸"} {group.title}
                </strong>
                <span className="muted">
                  ID {group.hotelIdLabel} · 老板 {group.owners.length} · 下级 {group.memberCount} ·
                  分店 {group.branches.length}
                </span>
              </button>
              <div className="account-group-body">
                {group.owners.length > 0 ? (
                  group.owners.map((item) => renderRow(item, 0))
                ) : (
                  <p className="muted hotel-account-empty">该组暂无酒店老板账号</p>
                )}
                {hotelOpen ? (
                  group.branches.length > 0 ? (
                    group.branches.map((branch) => {
                      const branchKey = `${group.key}::${branch.key}`;
                      const branchOpen = expandedBranches[branchKey] === true;
                      return (
                        <div key={branchKey} className="branch-group">
                          <button
                            type="button"
                            className="branch-group-head"
                            onClick={() => toggle(setExpandedBranches, branchKey, branchOpen)}
                          >
                            <strong>
                              {branchOpen ? "▾" : "▸"} {branch.title}
                            </strong>
                            <span className="muted">{branch.all.length} 人</span>
                          </button>
                          {branchOpen ? (
                            <div className="branch-group-body">
                              {branch.managers.map((node) => {
                                const managerKey = `${branchKey}::${node.manager.id}`;
                                const managerOpen = expandedManagers[managerKey] === true;
                                const hasSubs = node.subordinates.length > 0;
                                return (
                                  <div key={node.manager.id} className="manager-block">
                                    {hasSubs ? (
                                      <button
                                        type="button"
                                        className="manager-group-head"
                                        onClick={() =>
                                          toggle(setExpandedManagers, managerKey, managerOpen)
                                        }
                                      >
                                        <strong>
                                          {managerOpen ? "▾" : "▸"} 经理组 ·{" "}
                                          {node.manager.display_name}
                                        </strong>
                                        <span className="muted">
                                          下属 {node.subordinates.length}
                                        </span>
                                      </button>
                                    ) : null}
                                    {renderRow(node.manager, 1)}
                                    {hasSubs ? (
                                      managerOpen ? (
                                        node.subordinates.map((item) => renderRow(item, 2))
                                      ) : (
                                        <button
                                          type="button"
                                          className="linkish hotel-expand-hint depth-2-hint"
                                          onClick={() =>
                                            toggle(setExpandedManagers, managerKey, false)
                                          }
                                        >
                                          展开查看 {node.subordinates.length} 个下属账号
                                        </button>
                                      )
                                    ) : null}
                                  </div>
                                );
                              })}
                              {branch.loose.map((item) => renderRow(item, 1))}
                              {branch.all.length === 0 ? (
                                <p className="muted hotel-account-empty">该分店暂无账号</p>
                              ) : null}
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="linkish hotel-expand-hint"
                              onClick={() => toggle(setExpandedBranches, branchKey, false)}
                            >
                              展开查看 {branch.all.length} 个分店账号
                            </button>
                          )}
                        </div>
                      );
                    })
                  ) : (
                    <p className="muted hotel-account-empty">暂无分店账号</p>
                  )
                ) : group.memberCount > 0 ? (
                  <button
                    type="button"
                    className="linkish hotel-expand-hint"
                    onClick={() => toggle(setExpandedHotels, group.key, false)}
                  >
                    展开查看 {group.branches.length} 个分店 / {group.memberCount} 个下级账号
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
        {!loading && groups.length === 0 ? <p className="muted">没有匹配的账号</p> : null}
      </div>
      {groups.length > 0 ? (
        <div className="pager">
          <button
            type="button"
            className="linkish"
            disabled={currentPage <= 1}
            onClick={() => setPage((n) => Math.max(1, n - 1))}
          >
            上一页
          </button>
          <div className="pager-jump">
            <label className="pager-jump-label">
              第
              <input
                className="pager-input"
                type="number"
                min={1}
                max={totalPages}
                value={pageInput}
                onChange={(event) => setPageInput(event.target.value)}
                onBlur={() => goToPage(pageInput)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    goToPage(pageInput);
                  }
                }}
                aria-label="跳转到页码"
              />
              / {totalPages} 页
            </label>
            <button type="button" className="linkish" onClick={() => goToPage(pageInput)}>
              跳转
            </button>
            <span className="muted">共 {groups.length} 家酒店</span>
          </div>
          <button
            type="button"
            className="linkish"
            disabled={currentPage >= totalPages}
            onClick={() => setPage((n) => Math.min(totalPages, n + 1))}
          >
            下一页
          </button>
        </div>
      ) : null}
    </section>
  );
}
