import type { FormEvent } from "react";
import { useOrgHotelSetup, type Session } from "@hotel/client-core";

/** 老板「酒店账号设置」+ 生成酒店经理 */
export function HotelSetup(props: { session: Session; onChanged?: () => void }) {
  const state = useOrgHotelSetup(props.session, { onChanged: props.onChanged });

  function onSave(event: FormEvent) {
    event.preventDefault();
    void state.saveProfile();
  }

  function onCreate(event: FormEvent) {
    event.preventDefault();
    void state.createManager();
  }

  return (
    <section className="panel">
      <h2>{state.title}</h2>
      <p className="muted">{state.description}</p>
      <form className="form-grid" onSubmit={onSave}>
        <label>
          老板姓名
          <input value={state.ownerName} onChange={(e) => state.setOwnerName(e.target.value)} />
        </label>
        <label>
          酒店名称
          <input value={state.hotelTitle} onChange={(e) => state.setHotelTitle(e.target.value)} />
        </label>
        <div className="hotel-id-view">
          <span>酒店 ID</span>
          <strong className="hotel-id">{state.hotelIdText}</strong>
          <span className="muted">酒店账号只能查看，不能修改。</span>
          {state.hasHotelId ? (
            <button type="button" className="linkish" onClick={() => void state.copyHotelId()}>
              {state.copyLabel}
            </button>
          ) : null}
        </div>
        <button type="submit" className="primary" disabled={state.busy}>
          保存账号设置
        </button>
      </form>
      <form className="form-grid" onSubmit={onCreate}>
        <p className="muted">{state.managerIntro}</p>
        <label>
          分店酒店名称
          <input
            value={state.branchHotelName}
            onChange={(e) => state.setBranchHotelName(e.target.value)}
          />
        </label>
        <label>
          酒店经理姓名
          <input value={state.managerName} onChange={(e) => state.setManagerName(e.target.value)} />
        </label>
        <label>
          登录账号
          <input value={state.managerLogin} onChange={(e) => state.setManagerLogin(e.target.value)} />
        </label>
        <label>
          初始密码
          <input
            type="password"
            value={state.managerPassword}
            onChange={(e) => state.setManagerPassword(e.target.value)}
          />
        </label>
        <button type="submit" className="primary" disabled={state.busy}>
          生成酒店经理账号
        </button>
      </form>
      {state.message ? <p>{state.message}</p> : null}
      {state.error ? <p className="error">{state.error}</p> : null}
    </section>
  );
}
