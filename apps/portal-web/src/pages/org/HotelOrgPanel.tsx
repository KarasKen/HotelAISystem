import { useOrgPage, type Session } from "@hotel/client-core";
import { BranchAccountCreate } from "./BranchAccountCreate";
import { HotelManagedAccountList } from "./HotelManagedAccountList";
import { HotelSetup } from "./HotelSetup";

/** 老板 / 酒店经理等酒店侧角色：菜单 → 账号列表 / 生成账号 */
export function HotelOrgPanel(props: { session: Session; activeRegion?: string }) {
  const { scope, hub, openList, openCreate, backToMenu } = useOrgPage(
    props.session,
    props.activeRegion,
  );

  if (hub === "create") {
    return (
      <>
        <button type="button" className="linkish" onClick={backToMenu}>
          ← 返回组织与账号
        </button>
        {scope.showHotelSetup ? <HotelSetup session={props.session} /> : null}
        {scope.showBranchCreate ? (
          <BranchAccountCreate
            session={props.session}
            allowOwnerBranchCreate={scope.ownerInBranch}
            branchIdOverride={scope.lockedBranchId ?? null}
          />
        ) : null}
      </>
    );
  }

  if (hub === "list") {
    return (
      <HotelManagedAccountList
        session={props.session}
        onBack={backToMenu}
        branchIdFilter={scope.lockedBranchId}
      />
    );
  }

  return (
    <section className="panel">
      <h2>组织与账号</h2>
      <p className="muted">{scope.headline}</p>
      <div className="settings-menu">
        <button type="button" className="settings-item" onClick={openList}>
          <span>
            <strong>账号列表</strong>
            <br />
            <span className="muted">{scope.listHint}</span>
          </span>
          <span className="muted">›</span>
        </button>
        <button type="button" className="settings-item" onClick={openCreate}>
          <span>
            <strong>生成账号</strong>
            <br />
            <span className="muted">{scope.createHint}</span>
          </span>
          <span className="muted">›</span>
        </button>
      </div>
    </section>
  );
}
