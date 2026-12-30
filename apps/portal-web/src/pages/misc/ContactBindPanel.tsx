import { t, useContactBindPanel, type Session } from "@hotel/client-core";

export function ContactBindPanel(props: { session: Session }) {
  const state = useContactBindPanel(props.session);
  if (!state.visible) return null;

  return (
    <section className="panel">
      <h2>{t("绑定手机和邮箱")}</h2>
      <p className="muted">
        {t("绑定并验证后，可用于验证码登录、找回密码等安全功能。注册时如果没填验证码，可以在这里补上。")}
      </p>
      <div className="form-grid">
        <label>
          {t("国际邮箱")}
          <input
            value={state.email}
            onChange={(e) => state.setEmail(e.target.value)}
            autoComplete="email"
          />
        </label>
        <p className="muted">
          {state.emailVerified ? t("邮箱已验证") : t("邮箱尚未验证")}
          {state.currentEmail ? ` · ${state.currentEmail}` : ""}
        </p>
        <button type="button" disabled={state.busy} onClick={() => void state.sendEmailCode()}>
          {t("发送邮箱验证码")}
        </button>
        <label>
          {t("邮箱验证码")}
          <input value={state.emailCode} onChange={(e) => state.setEmailCode(e.target.value)} />
        </label>
        <button type="button" className="primary" disabled={state.busy} onClick={() => void state.bindEmail()}>
          {t("绑定邮箱")}
        </button>
        <label>
          {t("手机号")}
          <input
            value={state.phone}
            onChange={(e) => state.setPhone(e.target.value)}
            placeholder="+14155552671"
            autoComplete="tel"
          />
        </label>
        <p className="muted">
          {state.phoneVerified ? t("手机号已验证") : t("手机号尚未验证")}
          {state.currentPhone ? ` · ${state.currentPhone}` : ""}
        </p>
        <button type="button" disabled={state.busy} onClick={() => void state.sendPhoneCode()}>
          {t("发送短信验证码")}
        </button>
        <label>
          {t("短信验证码")}
          <input value={state.phoneCode} onChange={(e) => state.setPhoneCode(e.target.value)} />
        </label>
        <button type="button" className="primary" disabled={state.busy} onClick={() => void state.bindPhone()}>
          {t("绑定手机")}
        </button>
        {state.error ? <p className="error">{state.error}</p> : null}
        {state.notice ? <p className="muted">{state.notice}</p> : null}
      </div>
    </section>
  );
}
