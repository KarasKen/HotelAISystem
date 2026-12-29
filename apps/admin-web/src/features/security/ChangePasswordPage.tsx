import { useState, type FormEvent } from "react";
import { api } from "../../lib/client";
import type { PlatformSession } from "../../session";

const ROLE_LABEL: Record<string, string> = {
  system_admin: "系统管理员",
  ops_admin: "运营管理员",
  sub_ops_admin: "子运营管理员",
};

export function ChangePasswordPage(props: { session: PlatformSession }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    if (newPassword.length < 6) {
      setError("新密码至少 6 位");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("两次输入的新密码不一致");
      return;
    }
    setBusy(true);
    try {
      await api.request("POST", "/v1/auth/change-password", {
        body: {
          current_password: currentPassword,
          new_password: newPassword,
          ...(props.session.refreshToken
            ? { refresh_token: props.session.refreshToken }
            : {}),
        },
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setMessage("密码已更新。其他设备上的登录已失效，本机可继续使用。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "修改失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <h2>个人设置</h2>
      <p className="muted">
        {props.session.displayName} · {ROLE_LABEL[props.session.role] ?? props.session.role}
      </p>
      <div className="provider">
        <h3>修改登录密码</h3>
        <p className="muted">请输入当前密码和新密码。修改成功后，其他设备需要重新登录。</p>
        <form onSubmit={(event) => void submit(event)}>
          <label>
            当前密码
            <input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </label>
          <label>
            新密码
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
              minLength={6}
              required
            />
          </label>
          <label>
            确认新密码
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              autoComplete="new-password"
              minLength={6}
              required
            />
          </label>
          {error ? <p className="error">{error}</p> : null}
          {message ? <p className="muted">{message}</p> : null}
          <div className="row">
            <button type="submit" disabled={busy}>
              {busy ? "提交中…" : "保存新密码"}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
