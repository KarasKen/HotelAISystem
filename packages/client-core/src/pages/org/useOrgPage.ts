import { useState } from "react";
import type { Session } from "../../session";
import { resolveOrgScope, type OrgHub, type OrgScope } from "./orgRules";

export type OrgPageProps = { session: Session; activeRegion?: string };

export type OrgPageState = {
  scope: OrgScope;
  /** 二级菜单当前位置（平台角色不使用） */
  hub: OrgHub;
  openList: () => void;
  openCreate: () => void;
  backToMenu: () => void;
};

/** 「组织与账号」入口：决定各角色看到哪些面板，并管理 菜单 / 账号列表 / 生成账号 三态 */
export function useOrgPage(session: Session, activeRegion?: string): OrgPageState {
  const [hub, setHub] = useState<OrgHub>("menu");
  return {
    scope: resolveOrgScope(session, activeRegion),
    hub,
    openList: () => setHub("list"),
    openCreate: () => setHub("create"),
    backToMenu: () => setHub("menu"),
  };
}
