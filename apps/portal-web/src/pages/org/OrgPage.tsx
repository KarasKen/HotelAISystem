import { resolveOrgScope, type Session } from "@hotel/client-core";
import { HotelAccountsPanel } from "./HotelAccountsPanel";
import { HotelOrgPanel } from "./HotelOrgPanel";
import { PlatformAccountsPanel } from "./PlatformAccountsPanel";

/** 「组织与账号」页：平台角色看酒店账号总览 + 平台账号；酒店角色走菜单流程 */
export function OrgPage(props: { session: Session; activeRegion?: string }) {
  const scope = resolveOrgScope(props.session, props.activeRegion);
  if (scope.isPlatform) {
    return (
      <>
        <HotelAccountsPanel session={props.session} />
        <PlatformAccountsPanel session={props.session} />
      </>
    );
  }
  return <HotelOrgPanel session={props.session} activeRegion={props.activeRegion ?? "all"} />;
}

export { HotelAccountsPanel, HotelOrgPanel, PlatformAccountsPanel };
export { BranchAccountCreate } from "./BranchAccountCreate";
export { HotelManagedAccountList } from "./HotelManagedAccountList";
export { HotelSetup } from "./HotelSetup";
