import type { FormEvent } from "react";
import { t, useOrgPlatformAccounts, type Session } from "@hotel/client-core";
import { PasswordPair } from "./PasswordPair";

/** 平台账号（运营 / 子运营）管理 */
export function PlatformAccountsPanel(props: { session: Session }) {
  const state = useOrgPlatformAccounts(props.session);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void state.submit();
  }

  return (
    <section className="panel">
      <h2>{state.title}</h2>
      <p className="muted">{state.description}</p>
      {state.error ? <p className="error">{state.error}</p> : null}
      {state.message ? <p className="muted">{state.message}</p> : null}
      {state.canCreate ? (
        <form className="form-grid" onSubmit={onSubmit}>
          <h3>{state.createTitle}</h3>
          <label>
            {t("姓名")}
            <input value={state.displayName} onChange={(e) => state.setDisplayName(e.target.value)} />
          </label>
          <label>
            {t("登录账号")}
            <input value={state.loginName} onChange={(e) => state.setLoginName(e.target.value)} />
          </label>
          <PasswordPair fields={state.passwordFields} />
          <button type="submit" className="primary" disabled={state.busy}>
            {t("创建")}
          </button>
        </form>
      ) : null}
      <table>
        <thead>
          <tr>
            <th>{t("姓名")}</th>
            <th>{t("登录账号")}</th>
            <th>{t("角色")}</th>
            <th>{t("状态")}</th>
            <th>{t("操作")}</th>
          </tr>
        </thead>
        <tbody>
          {state.rows.map((row) => (
            <tr key={row.id}>
              <td>{row.name}</td>
              <td>{row.loginName}</td>
              <td>{row.roleText}</td>
              <td>{row.statusText}</td>
              <td>
                {row.canResetPassword ? (
                  <button
                    type="button"
                    className="linkish"
                    disabled={state.busy}
                    onClick={() => void state.resetPassword(row.account)}
                  >
                    {t("重置密码")}
                  </button>
                ) : null}{" "}
                {row.canResetLogin ? (
                  <button
                    type="button"
                    className="linkish"
                    disabled={state.busy}
                    onClick={() => void state.resetLogin(row.account)}
                  >
                    {t("重置账号")}
                  </button>
                ) : null}{" "}
                {row.canDelete ? (
                  <button
                    type="button"
                    className="linkish"
                    disabled={state.busy}
                    onClick={() => void state.removeAccount(row.account)}
                  >
                    {t("删除")}
                  </button>
                ) : null}
                {row.noActions ? "—" : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
