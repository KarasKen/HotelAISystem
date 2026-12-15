import { useEffect, useState, type FormEvent } from "react";
import { api } from "../../lib/client";
import type { PlatformSession } from "../../session";

type PlatformAccount = {
  id: string;
  display_name: string;
  login_name: string | null;
  role: string;
  status: string;
  can_reset_password: boolean;
  can_reset_login: boolean;
  can_delete: boolean;
};

const ROLE_LABEL: Record<string, string> = {
  system_admin: "系统管理员",
  ops_admin: "运营管理员",
  sub_ops_admin: "子运营管理员",
};

export function PlatformAccountsPage(props: { session: PlatformSession }) {
  const [items, setItems] = useState<PlatformAccount[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [displayName, setDisplayName] = useState("");
  const [loginName, setLoginName] = useState("");
  const [password, setPassword] = useState("");
  const createRole =
    props.session.role === "system_admin" ? "ops_admin" : "sub_ops_admin";
  const canCreate =
    props.session.role === "system_admin" || props.session.role === "ops_admin";

  async function reload() {
    try {
      const res = await api.request<{ items: PlatformAccount[] }>(
        "GET",
        "/v1/organization/platform-accounts",
      );
      setItems(res.items);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载失败");
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  async function createAccount(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      await api.request("POST", "/v1/organization/platform-accounts", {
        body: {
          display_name: displayName.trim(),
          login_name: loginName.trim(),
          password,
          role: createRole,
        },
      });
      setDisplayName("");
      setLoginName("");
      setPassword("");
      setMessage(
        createRole === "ops_admin" ? "运营管理员已创建" : "子运营管理员已创建",
      );
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建失败");
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword(row: PlatformAccount) {
    const next = window.prompt(`为「${row.display_name}」设置新密码（至少 6 位）`);
    if (!next) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      await api.request("POST", `/v1/organization/platform-accounts/${row.id}/reset-password`, {
        body: { password: next },
      });
      setMessage(`已重置 ${row.display_name} 的密码，其现有登录已失效`);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "重置密码失败");
    } finally {
      setBusy(false);
    }
  }

  async function resetLogin(row: PlatformAccount) {
    const next = window.prompt(`为「${row.display_name}」设置新的登录账号`, row.login_name ?? "");
    if (!next) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      await api.request("POST", `/v1/organization/platform-accounts/${row.id}/reset-login`, {
        body: { login_name: next.trim() },
      });
      setMessage(`已重置 ${row.display_name} 的登录账号，其现有登录已失效`);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "重置账号失败");
    } finally {
      setBusy(false);
    }
  }

  async function removeAccount(row: PlatformAccount) {
    if (!window.confirm(`确认删除「${row.display_name}」（${row.login_name ?? ""}）？此操作不可恢复。`)) {
      return;
    }
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      await api.request("DELETE", `/v1/organization/platform-accounts/${row.id}`);
      setMessage(`已删除 ${row.display_name}`);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <h2>平台账号</h2>
      <p className="muted">
        {props.session.role === "system_admin"
          ? "系统管理员可创建运营账号，并重置其密码与登录账号。"
          : props.session.role === "ops_admin"
            ? "运营管理员可创建自己的子运营账号，并重置密码或删除。"
            : "子运营管理员仅可查看相关账号。"}
      </p>
      {error ? <p className="error">{error}</p> : null}
      {message ? <p className="muted">{message}</p> : null}

      {canCreate ? (
        <form className="provider" onSubmit={(event) => void createAccount(event)}>
          <h3>新建{createRole === "ops_admin" ? "运营管理员" : "子运营管理员"}</h3>
          <label>
            姓名
            <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} required />
          </label>
          <label>
            登录账号
            <input value={loginName} onChange={(e) => setLoginName(e.target.value)} required />
          </label>
          <label>
            初始密码
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={6}
              required
            />
          </label>
          <div className="row">
            <button type="submit" disabled={busy}>
              创建
            </button>
          </div>
        </form>
      ) : null}

      <div className="provider">
        <h3>账号列表</h3>
        <table className="plain-table">
          <thead>
            <tr>
              <th>姓名</th>
              <th>登录账号</th>
              <th>角色</th>
              <th>状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {items.map((row) => (
              <tr key={row.id}>
                <td>{row.display_name}</td>
                <td>{row.login_name ?? "—"}</td>
                <td>{ROLE_LABEL[row.role] ?? row.role}</td>
                <td>{row.status}</td>
                <td>
                  <div className="row">
                    {row.can_reset_password ? (
                      <button type="button" className="secondary" disabled={busy} onClick={() => void resetPassword(row)}>
                        重置密码
                      </button>
                    ) : null}
                    {row.can_reset_login ? (
                      <button type="button" className="secondary" disabled={busy} onClick={() => void resetLogin(row)}>
                        重置账号
                      </button>
                    ) : null}
                    {row.can_delete ? (
                      <button type="button" className="secondary" disabled={busy} onClick={() => void removeAccount(row)}>
                        删除
                      </button>
                    ) : null}
                    {!row.can_reset_password && !row.can_reset_login && !row.can_delete ? "—" : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
