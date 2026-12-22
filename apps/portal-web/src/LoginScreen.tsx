import type { FormEvent } from "react";
import { t, useLoginForm, type Session } from "@hotel/client-core";
import { LanguageSelect } from "./LanguagePicker";

/** 登录页：只负责布局与渲染，登录流程在 client-core 的 useLoginForm */
export function LoginScreen(props: { onEnter: (session: Session) => void; initialError?: string | null }) {
  const form = useLoginForm({
    onEnter: props.onEnter,
    initialError: props.initialError ?? null,
  });
  const { mode, setMode, fields, setField, busy, error } = form;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void form.submit();
  }

  return (
    <div className="login-page" data-channel="web">
      <div className="login-card">
        <div className="login-brand">
          <div className="login-brand-top">
            <div className="channel">{t("网页版")}</div>
            <LanguageSelect className="on-dark" />
          </div>
          <h1>{t("酒店服务平台")}</h1>
          <p>{t("所有角色使用同一个入口登录。系统按账号身份打开对应权限的页面。")}</p>
        </div>
        <div className="login-form">
          <div className="tabs">
            <button type="button" className={mode === "account" ? "active" : ""} onClick={() => setMode("account")}>
              {t("账号登录")}
            </button>
            <button type="button" className={mode === "register" ? "active" : ""} onClick={() => setMode("register")}>
              {t("注册酒店账号")}
            </button>
            <button type="button" className={mode === "guest" ? "active" : ""} onClick={() => setMode("guest")}>
              {t("旅客入住码")}
            </button>
          </div>
          {mode === "account" ? (
            <form className="login-form" style={{ padding: 0 }} onSubmit={onSubmit}>
              <label>
                <span className="field-title">
                  {t("账号")} <span className="req">{t("必填")}</span>
                </span>
                <input
                  value={fields.loginName}
                  onChange={(e) => setField("loginName", e.target.value)}
                  autoComplete="username"
                  required
                />
              </label>
              <label>
                <span className="field-title">
                  {t("密码")} <span className="req">{t("必填")}</span>
                </span>
                <input
                  type="password"
                  value={fields.password}
                  onChange={(e) => setField("password", e.target.value)}
                  autoComplete="current-password"
                  required
                />
              </label>
              <label>
                <span className="field-title">
                  {t("酒店 ID")} <span className="opt">{t("经理、服务员、AI 必填")}</span>
                </span>
                <input
                  value={fields.hotelPublicId}
                  onChange={(e) => setField("hotelPublicId", e.target.value)}
                  autoComplete="off"
                  placeholder={t("酒店经理、服务员和 AI 账号填写")}
                />
              </label>
              <button type="submit" disabled={busy}>
                {form.submitLabel}
              </button>
              <p className="hint">{t("酒店老板和平台账号不用填写酒店 ID。酒店 ID 由系统分配，酒店账号可在组织与账号里查看。")}</p>
            </form>
          ) : mode === "register" ? (
            <form className="login-form" style={{ padding: 0 }} onSubmit={onSubmit}>
              <p className="hint">
                {t("注册只创建酒店老板账号。酒店经理、服务员和 AI 账号不能在这里注册，由酒店内部生成。注册成功后，系统会分配酒店 ID，生成后不能修改。")}
              </p>
              <label>
                <span className="field-title">
                  {t("登录账号")} <span className="req">{t("必填")}</span>
                </span>
                <input
                  value={fields.loginName}
                  onChange={(e) => setField("loginName", e.target.value)}
                  autoComplete="username"
                  required
                />
              </label>
              <label>
                <span className="field-title">
                  {t("密码")} <span className="req">{t("必填")}</span>
                </span>
                <input
                  type="password"
                  value={fields.password}
                  onChange={(e) => setField("password", e.target.value)}
                  autoComplete="new-password"
                  required
                />
              </label>
              <label>
                <span className="field-title">
                  {t("确认密码")} <span className="req">{t("必填")}</span>
                </span>
                <input
                  type="password"
                  value={fields.confirm}
                  onChange={(e) => setField("confirm", e.target.value)}
                  autoComplete="new-password"
                  required
                />
              </label>
              <label>
                <span className="field-title">
                  {t("老板姓名")} <span className="opt">{t("可选，可稍后在账号设置里填写")}</span>
                </span>
                <input value={fields.displayName} onChange={(e) => setField("displayName", e.target.value)} />
              </label>
              <label>
                <span className="field-title">
                  {t("酒店名称")} <span className="opt">{t("可选，可稍后在账号设置里填写")}</span>
                </span>
                <input value={fields.hotelName} onChange={(e) => setField("hotelName", e.target.value)} />
              </label>
              <button type="submit" disabled={busy}>
                {form.submitLabel}
              </button>
            </form>
          ) : (
            <form className="login-form" style={{ padding: 0 }} onSubmit={onSubmit}>
              <label>
                <span className="field-title">
                  {t("一次性入住码")} <span className="req">{t("必填")}</span>
                </span>
                <input value={fields.code} onChange={(e) => setField("code", e.target.value)} required />
              </label>
              <label>
                <span className="field-title">
                  {t("称呼")} <span className="opt">{t("可选")}</span>
                </span>
                <input value={fields.label} onChange={(e) => setField("label", e.target.value)} />
              </label>
              <button type="submit" disabled={busy}>
                {form.submitLabel}
              </button>
            </form>
          )}
          {error ? <p className="error">{error}</p> : null}
          <p className="hint">{t("酒店老板、平台账号、酒店经理、服务员和客房 AI 使用账号登录；住店旅客使用入住码。")}</p>
        </div>
      </div>
    </div>
  );
}
