import { Pressable, Text, View } from "react-native";
import { resolveOrgScope, t, type Session } from "@hotel/client-core";
import { BranchAccountCreate } from "./BranchAccountCreate";
import { HotelSetup } from "./HotelSetup";
import { orgStyles as styles } from "./orgStyles";

/** 「生成账号」页：老板（全局）= 酒店设置 + 生成经理；经理 / 老板分店模式 = 生成本店下级 */
export function OrgCreatePage(props: {
  session: Session;
  onBack: () => void;
  /** 老板分店模式：锁定本店建下级 */
  branchIdOverride?: string | undefined;
}) {
  const scope = resolveOrgScope(props.session, props.branchIdOverride);
  return (
    <View style={styles.card}>
      <Pressable onPress={props.onBack}>
        <Text style={styles.link}>{t("← 返回组织与账号")}</Text>
      </Pressable>
      <Text style={styles.cardTitle}>{t("生成账号")}</Text>
      {scope.showHotelSetup ? <HotelSetup session={props.session} /> : null}
      {scope.showBranchCreate ? (
        <BranchAccountCreate
          session={props.session}
          allowOwnerBranchCreate={scope.ownerInBranch}
          branchIdOverride={scope.lockedBranchId ?? null}
        />
      ) : null}
    </View>
  );
}
