import type { FormEvent } from "react";
import { t, useOrgHotelSetup, type Session } from "@hotel/client-core";
import { PasswordPair } from "./PasswordPair";

/** 老板「酒店账号设置」+ 生成副总/经理；副总仅生成经理 */
export function HotelSetup(props: { session: Session; onChanged?: () => void }) {
  const state = useOrgHotelSetup(props.session, { onChanged: props.onChanged });

  function onSave(event: FormEvent) {
    event.preventDefault();
    void state.saveProfile();
  }

  function onCreateManager(event: FormEvent) {
    event.preventDefault();
    void state.createManager();
  }

  function onCreateVp(event: FormEvent) {
    event.preventDefault();
    void state.createVp();
  }

  return (
    <section className="panel">
      <h2>{state.title}</h2>
      <p className="muted">{state.description}</p>

      {state.isOwner ? (
        <form className="form-grid" onSubmit={onSave}>
          <label>
            {t("老板姓名")}
            <input value={state.ownerName} onChange={(e) => state.setOwnerName(e.target.value)} />
          </label>
          <label>
            {t("酒店名称")}
            <input value={state.hotelTitle} onChange={(e) => state.setHotelTitle(e.target.value)} />
          </label>
          <div className="hotel-id-view">
            <span>{t("酒店 ID")}</span>
            <strong className="hotel-id">{state.hotelIdText}</strong>
            <span className="muted">{t("酒店账号只能查看，不能修改。")}</span>
            {state.hasHotelId ? (
              <button type="button" className="linkish" onClick={() => void state.copyHotelId()}>
                {state.copyLabel}
              </button>
            ) : null}
          </div>
          <button type="submit" className="primary" disabled={state.busy}>
            {t("保存账号设置")}
          </button>
        </form>
      ) : null}

      {state.isOwner ? (
        <form className="form-grid" onSubmit={onCreateVp}>
          <p className="muted">{state.vpIntro}</p>
          <label>
            {t("副总姓名")}
            <input value={state.vpName} onChange={(e) => state.setVpName(e.target.value)} />
          </label>
          <label>
            {t("登录账号")}
            <input value={state.vpLogin} onChange={(e) => state.setVpLogin(e.target.value)} />
          </label>
          <PasswordPair fields={state.vpPasswordFields} />
          <button type="submit" className="primary" disabled={state.busy}>
            {t("生成副总账号")}
          </button>
        </form>
      ) : null}

      <form className="form-grid" onSubmit={onCreateManager}>
        <p className="muted">{state.managerIntro}</p>
        <label>
          {t("分店酒店名称")}
          <input
            value={state.branchHotelName}
            onChange={(e) => state.setBranchHotelName(e.target.value)}
          />
        </label>
        <label>
          {t("分店时区")}
          <select
            value={state.branchTimezoneSelect}
            onChange={(e) => state.setBranchTimezoneSelect(e.target.value)}
          >
            {state.branchTimezoneOptions.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        {state.showCustomBranchTimezone ? (
          <label>
            {t("IANA 时区")}
            <input
              value={state.branchTimezoneCustom}
              placeholder="Asia/Tokyo"
              onChange={(e) => state.setBranchTimezoneCustom(e.target.value)}
            />
          </label>
        ) : null}
        <label>
          {t("酒店经理姓名")}
          <input value={state.managerName} onChange={(e) => state.setManagerName(e.target.value)} />
        </label>
        <label>
          {t("登录账号")}
          <input value={state.managerLogin} onChange={(e) => state.setManagerLogin(e.target.value)} />
        </label>
        <PasswordPair fields={state.passwordFields} />
        <button type="submit" className="primary" disabled={state.busy}>
          {t("生成酒店经理账号")}
        </button>
      </form>

      {state.message ? <p>{state.message}</p> : null}
      {state.error ? <p className="error">{state.error}</p> : null}
    </section>
  );
}
