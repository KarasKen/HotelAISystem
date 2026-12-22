import { t, useOrgPage, type Session } from "@hotel/client-core";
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
          {t("← 返回组织与账号")}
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
    // 老板/副总账号列表始终全酒店，不受顶栏分店切换影响（分店模式只锁「生成账号」）
    return <HotelManagedAccountList session={props.session} onBack={backToMenu} />;
  }

  return (
    <section className="panel">
      <h2>{t("组织与账号")}</h2>
      <p className="muted">{scope.headline}</p>
      <div className="settings-menu">
        <button type="button" className="settings-item" onClick={openList}>
          <span>
            <strong>{t("账号列表")}</strong>
            <br />
            <span className="muted">{scope.listHint}</span>
          </span>
          <span className="muted">›</span>
        </button>
        <button type="button" className="settings-item" onClick={openCreate}>
          <span>
            <strong>{t("生成账号")}</strong>
            <br />
            <span className="muted">{scope.createHint}</span>
          </span>
          <span className="muted">›</span>
        </button>
      </div>
    </section>
  );
}
