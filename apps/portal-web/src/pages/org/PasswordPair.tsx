import { t, type PasswordFieldsState } from "@hotel/client-core";

/** 创建账号时的「初始密码 + 确认密码 + 显示/隐藏」。逻辑在 usePasswordFields。 */
export function PasswordPair(props: { fields: PasswordFieldsState; label?: string }) {
  const { fields, label = t("初始密码") } = props;
  const type = fields.visible ? "text" : "password";
  return (
    <>
      <label>
        {t("{label}（至少 6 位）", { label })}
        <span className="password-input">
          <input
            type={type}
            value={fields.password}
            autoComplete="new-password"
            onChange={(e) => fields.setPassword(e.target.value)}
          />
          <button type="button" className="linkish" onClick={fields.toggleVisible}>
            {fields.toggleLabel}
          </button>
        </span>
      </label>
      <label>
        {t("确认密码")}
        <input
          type={type}
          value={fields.confirmPassword}
          autoComplete="new-password"
          placeholder={t("再输入一次初始密码")}
          onChange={(e) => fields.setConfirmPassword(e.target.value)}
        />
      </label>
      {fields.liveHint ? <p className="error">{fields.liveHint}</p> : null}
    </>
  );
}
