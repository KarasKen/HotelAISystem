import type { FormEvent } from "react";
import { t, useLoginForm, type Session } from "@hotel/client-core";
import { LanguageSelect } from "./LanguagePicker";

/** 登录页：只负责布局与渲染，登录流程在 client-core 的 useLoginForm */
export function LoginScreen(props: {
  onEnter: (session: Session) => void;
  initialError?: string | null;
  brandIconUrl?: string | null;
}) {
  const form = useLoginForm({
    onEnter: props.onEnter,
    initialError: props.initialError ?? null,
  });
  const { mode, setMode, fields, setField, busy, error, notice, savedLogins } = form;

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
          {props.brandIconUrl ? (
            <img className="login-brand-icon" src={props.brandIconUrl} alt={t("酒店服务平台")} />
          ) : null}
          <h1>{t("酒店服务平台")}</h1>
          <p>{t("所有角色使用同一个入口登录。系统按账号身份打开对应权限的页面。")}</p>
        </div>
        <div className="login-form">
          <div className="tabs">
            <button type="button" className={mode === "account" ? "active" : ""} onClick={() => setMode("account")}>
              {t("账号登录")}
            </button>
            <button type="button" className={mode === "otp" ? "active" : ""} onClick={() => setMode("otp")}>
              {t("验证码登录")}
            </button>
            <button type="button" className={mode === "register" ? "active" : ""} onClick={() => setMode("register")}>
              {t("注册酒店账号")}
            </button>
            <button type="button" className={mode === "recover" ? "active" : ""} onClick={() => setMode("recover")}>
              {t("找回密码")}
            </button>
            <button type="button" className={mode === "guest" ? "active" : ""} onClick={() => setMode("guest")}>
              {t("旅客入住码")}
            </button>
          </div>
          {mode === "account" ? (
            <form className="login-form" style={{ padding: 0 }} onSubmit={onSubmit}>
              {savedLogins.length ? (
                <div className="saved-logins">
                  <p className="hint">{t("本机已保存的账号")}</p>
                  <p className="hint">{t("点选一套即可填入账号、密码和酒店 ID")}</p>
                  <div className="saved-login-list">
                    {savedLogins.map((item) => (
                      <div key={item.id} className="saved-login-row">
                        <button type="button" className="saved-login-pick" onClick={() => form.applySavedLogin(item.id)}>
                          <strong>{item.loginName}</strong>
                          {item.hotelPublicId ? <span>{t("酒店 ID")} {item.hotelPublicId}</span> : null}
                        </button>
                        <button type="button" className="saved-login-forget" onClick={() => void form.forgetSavedLogin(item.id)}>
                          {t("删除")}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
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
              <p className="hint">{t("酒店老板可用登录名、已验证邮箱或手机号登录。经理、服务员、AI 仍需填写酒店 ID。")}</p>
            </form>
          ) : mode === "otp" ? (
            <form className="login-form" style={{ padding: 0 }} onSubmit={onSubmit}>
              <p className="hint">{t("酒店老板可用已验证手机号收取验证码登录。")}</p>
              <label>
                <span className="field-title">
                  {t("手机号")} <span className="req">{t("必填")}</span>
                </span>
                <input
                  value={fields.otpPhone}
                  onChange={(e) => setField("otpPhone", e.target.value)}
                  placeholder="+14155552671"
                  required
                />
              </label>
              <button type="button" disabled={busy} onClick={() => void form.sendOtpCode()}>
                {t("发送验证码")}
              </button>
              <label>
                <span className="field-title">
                  {t("验证码")} <span className="req">{t("必填")}</span>
                </span>
                <input value={fields.otpCode} onChange={(e) => setField("otpCode", e.target.value)} required />
              </label>
              <button type="submit" disabled={busy}>
                {form.submitLabel}
              </button>
            </form>
          ) : mode === "register" ? (
            <form className="login-form" style={{ padding: 0 }} onSubmit={onSubmit}>
              <p className="hint">
                {t("注册只创建酒店老板账号。必须同时验证国际邮箱和带国家区号的手机号。没有免费试用，开通后按订阅、按量或综合付费。")}
              </p>
              <label>
                <span className="field-title">
                  {t("国际邮箱")} <span className="req">{t("必填")}</span>
                </span>
                <input
                  value={fields.email}
                  onChange={(e) => setField("email", e.target.value)}
                  autoComplete="email"
                  required
                />
              </label>
              <label>
                <span className="field-title">
                  {t("手机号")} <span className="req">{t("必填")}</span>
                </span>
                <input
                  value={fields.phone}
                  onChange={(e) => setField("phone", e.target.value)}
                  placeholder="+14155552671"
                  required
                />
              </label>
              <button type="button" disabled={busy} onClick={() => void form.sendRegisterCodes()}>
                {t("发送邮箱和短信验证码")}
              </button>
              <label>
                <span className="field-title">
                  {t("邮箱验证码")} <span className="req">{t("必填")}</span>
                </span>
                <input value={fields.emailCode} onChange={(e) => setField("emailCode", e.target.value)} required />
              </label>
              <label>
                <span className="field-title">
                  {t("短信验证码")} <span className="req">{t("必填")}</span>
                </span>
                <input value={fields.phoneCode} onChange={(e) => setField("phoneCode", e.target.value)} required />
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
          ) : mode === "recover" ? (
            <form className="login-form" style={{ padding: 0 }} onSubmit={onSubmit}>
              <p className="hint">{t("用已验证的邮箱或手机号找回酒店老板账号。")}</p>
              <label>
                {t("找回方式")}
                <select
                  value={fields.recoverChannel}
                  onChange={(e) => setField("recoverChannel", e.target.value)}
                >
                  <option value="email">{t("邮箱")}</option>
                  <option value="sms">{t("手机号")}</option>
                </select>
              </label>
              <label>
                <span className="field-title">
                  {fields.recoverChannel === "email" ? t("邮箱") : t("手机号")}{" "}
                  <span className="req">{t("必填")}</span>
                </span>
                <input
                  value={fields.recoverTarget}
                  onChange={(e) => setField("recoverTarget", e.target.value)}
                  required
                />
              </label>
              <button type="button" disabled={busy} onClick={() => void form.sendRecoverCode()}>
                {t("发送验证码")}
              </button>
              <label>
                <span className="field-title">
                  {t("验证码")} <span className="req">{t("必填")}</span>
                </span>
                <input value={fields.recoverCode} onChange={(e) => setField("recoverCode", e.target.value)} required />
              </label>
              <label>
                <span className="field-title">
                  {t("新密码")} <span className="req">{t("必填")}</span>
                </span>
                <input
                  type="password"
                  value={fields.newPassword}
                  onChange={(e) => setField("newPassword", e.target.value)}
                  required
                />
              </label>
              <label>
                <span className="field-title">
                  {t("确认密码")} <span className="req">{t("必填")}</span>
                </span>
                <input
                  type="password"
                  value={fields.newPasswordConfirm}
                  onChange={(e) => setField("newPasswordConfirm", e.target.value)}
                  required
                />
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
          {notice ? <p className="hint">{notice}</p> : null}
          <p className="hint">{t("酒店老板、平台账号、酒店经理、服务员和客房 AI 使用账号登录；住店旅客使用入住码。")}</p>
        </div>
      </div>
    </div>
  );
}
