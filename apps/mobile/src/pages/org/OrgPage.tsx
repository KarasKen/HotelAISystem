import { Pressable, Text, View } from "react-native";
import { useOrgPage, type Session } from "@hotel/client-core";
import { HotelAccountsPanel } from "./HotelAccountsPanel";
import { OrgAccountListPage } from "./OrgAccountListPage";
import { OrgCreatePage } from "./OrgCreatePage";
import { PlatformAccountsPanel } from "./PlatformAccountsPanel";
import { orgStyles as styles } from "./orgStyles";

/** 「组织与账号」页：平台角色看酒店账号总览 + 平台账号；酒店角色走菜单流程 */
export function OrgPage(props: { session: Session; activeRegion?: string }) {
  const { scope, hub, openList, openCreate, backToMenu } = useOrgPage(
    props.session,
    props.activeRegion,
  );

  if (scope.isPlatform) {
    return (
      <>
        <HotelAccountsPanel session={props.session} />
        <PlatformAccountsPanel session={props.session} />
      </>
    );
  }

  if (hub === "create") {
    return (
      <OrgCreatePage
        session={props.session}
        onBack={backToMenu}
        branchIdOverride={scope.lockedBranchId}
      />
    );
  }
  if (hub === "list") {
    return (
      <OrgAccountListPage
        session={props.session}
        onBack={backToMenu}
        branchIdFilter={scope.lockedBranchId}
      />
    );
  }

  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>组织与账号</Text>
      <Text style={styles.muted}>{scope.headline}</Text>
      <Pressable style={styles.settingsItem} onPress={openList}>
        <View>
          <Text style={styles.settingsItemTitle}>账号列表</Text>
          <Text style={styles.muted}>{scope.listHint}</Text>
        </View>
        <Text style={styles.muted}>›</Text>
      </Pressable>
      <Pressable style={styles.settingsItem} onPress={openCreate}>
        <View>
          <Text style={styles.settingsItemTitle}>生成账号</Text>
          <Text style={styles.muted}>{scope.createHint}</Text>
        </View>
        <Text style={styles.muted}>›</Text>
      </Pressable>
    </View>
  );
}

export { HotelAccountsPanel, PlatformAccountsPanel, OrgAccountListPage, OrgCreatePage };
export { BranchAccountCreate } from "./BranchAccountCreate";
export { HotelSetup } from "./HotelSetup";
