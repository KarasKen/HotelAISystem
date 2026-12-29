import { t, useOrgAccountEditor, type OrgManagedAccount, type Session } from "@hotel/client-core";

/** 老板编辑副总管辖分店/经理，或编辑经理归属副总；含重置与删除 */
export function AccountOrgEditor(props: {
  session: Session;
  account: OrgManagedAccount;
  onSaved: (message: string) => void;
  onClose: () => void;
  onDeleted: (message: string) => void;
  resetPassword: (row: OrgManagedAccount) => Promise<void>;
  resetCredentials: (row: OrgManagedAccount) => Promise<void>;
  removeAccount: (row: OrgManagedAccount) => Promise<boolean>;
}) {
  const state = useOrgAccountEditor(props.session, props.account, {
    onSaved: props.onSaved,
    onClose: props.onClose,
    onDeleted: props.onDeleted,
    resetPassword: props.resetPassword,
    resetCredentials: props.resetCredentials,
    removeAccount: props.removeAccount,
  });

  return (
    <section className="panel">
      <button type="button" className="linkish" onClick={state.close}>
        {t("← 返回账号列表")}
      </button>
      <h2>{state.headline}</h2>
      <p className="muted">{state.subtitle}</p>
      {state.error ? <p className="error">{state.error}</p> : null}
      {state.message ? <p className="muted">{state.message}</p> : null}

      {state.isVp ? (
        <div className="form-grid">
          <h3>{t("负责的分店与经理")}</h3>
          <p className="muted">{t("每个分店对应一位酒店经理。勾选即划入该副总管辖，可从其他副总移交。")}</p>
          {!state.loaded ? <p className="muted">{t("加载中…")}</p> : null}
          {state.loaded && state.managers.length === 0 ? (
            <p className="muted">{t("暂无酒店经理可划定。")}</p>
          ) : null}
          {state.managers.map((row) => {
            const checked = state.selectedBranchIds.includes(row.branch_id);
            const otherVp =
              row.managed_by_account_id && row.managed_by_account_id !== props.account.id
                ? row.managed_by_display_name?.trim() || t("其他副总")
                : "";
            return (
              <label key={row.branch_id} className="check-row">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => state.toggleBranch(row.branch_id)}
                />
                <span>
                  {row.branch_display_name} · {row.display_name}
                  {otherVp ? <span className="muted">{t("（现属副总 {name}）", { name: otherVp })}</span> : null}
                </span>
              </label>
            );
          })}
          <button
            type="button"
            className="primary"
            disabled={state.busy || !state.loaded}
            onClick={() => void state.saveVpScope()}
          >
            {t("保存管辖范围")}
          </button>
        </div>
      ) : null}

      {state.isManager ? (
        <div className="form-grid">
          <h3>{t("归属副总")}</h3>
          <p className="muted">{t("经理即分店；点选后划入对应副总管辖。")}</p>
          {!state.loaded ? <p className="muted">{t("加载中…")}</p> : null}
          <label className="check-row">
            <input
              type="radio"
              name="managed-vp"
              checked={!state.selectedVpId}
              onChange={() => state.setSelectedVpId("")}
            />
            <span>{t("不归属副总（仅老板管辖）")}</span>
          </label>
          {state.vps.map((vp) => (
            <label key={vp.id} className="check-row">
              <input
                type="radio"
                name="managed-vp"
                checked={state.selectedVpId === vp.id}
                onChange={() => state.setSelectedVpId(vp.id)}
              />
              <span>
                {vp.display_name}
                {vp.login_name ? ` · ${vp.login_name}` : ""}
              </span>
            </label>
          ))}
          <button
            type="button"
            className="primary"
            disabled={state.busy || !state.loaded}
            onClick={() => void state.saveManagerVp()}
          >
            {t("保存归属")}
          </button>
        </div>
      ) : null}

      <div className="form-grid">
        <h3>{t("账号操作")}</h3>
        <div className="row-actions">
          {state.canResetPassword ? (
            <button type="button" disabled={state.busy} onClick={() => void state.resetPassword()}>
              {t("重置密码")}
            </button>
          ) : null}
          {state.canResetCredentials ? (
            <button type="button" disabled={state.busy} onClick={() => void state.resetCredentials()}>
              {t("重置账号")}
            </button>
          ) : null}
          {state.canDelete ? (
            <button
              type="button"
              className="danger"
              disabled={state.busy}
              onClick={() => void state.removeAccount()}
            >
              {t("删除")}
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
