import type { FormEvent } from "react";
import { t, useChangePasswordPanel, type Session } from "@hotel/client-core";

export function ChangePasswordPanel(props: { session: Session; onBack?: () => void }) {
  const state = useChangePasswordPanel(props.session);

  if (state.isGuest) {
    return (
      <section className="panel">
        <h2>{state.title}</h2>
        <p className="muted">{state.guestNotice}</p>
      </section>
    );
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void state.submit();
  }

  return (
    <section className="panel">
      {props.onBack ? (
        <button type="button" className="linkish" onClick={props.onBack}>
          {t("← 返回个人设置")}
        </button>
      ) : null}
      <h2>{state.title}</h2>
      <p className="muted">{state.description}</p>
      <form className="form-grid" onSubmit={onSubmit}>
        <label>
          {t("当前密码")}
          <input
            type="password"
            value={state.currentPassword}
            onChange={(e) => state.setCurrentPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </label>
        <label>
          {t("新密码")}
          <input
            type="password"
            value={state.newPassword}
            onChange={(e) => state.setNewPassword(e.target.value)}
            autoComplete="new-password"
            minLength={state.minLength}
            required
          />
        </label>
        <label>
          {t("确认新密码")}
          <input
            type="password"
            value={state.confirmPassword}
            onChange={(e) => state.setConfirmPassword(e.target.value)}
            autoComplete="new-password"
            minLength={state.minLength}
            required
          />
        </label>
        {state.error ? <p className="error">{state.error}</p> : null}
        {state.message ? <p className="muted">{state.message}</p> : null}
        <button type="submit" className="primary" disabled={state.busy}>
          {state.busy ? t("提交中…") : t("保存新密码")}
        </button>
      </form>
    </section>
  );
}
