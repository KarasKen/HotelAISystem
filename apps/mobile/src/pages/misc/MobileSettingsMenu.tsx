import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { t, useSettingsMenu, type ArchiveTaskItem, type Session } from "@hotel/client-core";
import { BillingPage } from "./BillingPage";
import { FinancePage } from "./FinancePage";
import { HomePage } from "./HomePage";
import { PersonalSettingsPanel } from "./PersonalSettingsPanel";
import { RoomsPage } from "./RoomsPage";
import { ServicePolicyPage } from "./ServicePolicyPage";
import { GuestMicIdlePage } from "./GuestMicIdlePage";
import { BranchTimezonePage } from "./BranchTimezonePage";
import { TokenLimitsPage } from "./TokenLimitsPage";
import { TokenUsagePage } from "./TokenUsagePage";
import { miscStyles as s } from "./miscStyles";

function ArchiveTaskRow(props: { task: ArchiveTaskItem }) {
  const { task } = props;
  const detail = [task.statusText, ...task.meta, ...(task.summary ? [task.summary] : [])].join(" · ");
  return (
    <View style={s.settingsItem}>
      <View style={s.settingsItemText}>
        <Text style={s.settingsItemTitle}>{task.title}</Text>
        <Text style={s.muted}>{detail}</Text>
      </View>
    </View>
  );
}

/**
 * 设置菜单（移动版）。菜单项/角色规则/回收站/已完成库逻辑均来自 useSettingsMenu。
 * 「组织与账号」页由别的模块负责，通过 renderOrg 注入。
 */
export function MobileSettingsMenu(props: {
  session: Session;
  activeRegion?: string;
  onLogout?: () => void;
  renderOrg?: (activeRegion: string | undefined) => ReactNode;
}) {
  const menu = useSettingsMenu(props.session, props.activeRegion);

  const backLink = (
    <Pressable onPress={menu.back}>
      <Text style={s.link}>{t("← 返回设置")}</Text>
    </Pressable>
  );

  switch (menu.view) {
    case "personal":
      return <PersonalSettingsPanel session={props.session} onBack={menu.back} />;
    case "home":
      return (
        <View>
          {backLink}
          <HomePage session={props.session} />
        </View>
      );
    case "org":
      return (
        <View>
          {backLink}
          {props.renderOrg ? props.renderOrg(props.activeRegion) : null}
        </View>
      );
    case "rooms":
      return (
        <View>
          {backLink}
          <RoomsPage session={props.session} />
        </View>
      );
    case "policy":
      return (
        <View>
          {backLink}
          <ServicePolicyPage session={props.session} activeRegion={props.activeRegion} />
        </View>
      );
    case "finance":
      return (
        <View>
          {backLink}
          <FinancePage session={props.session} />
        </View>
      );
    case "billing":
      return (
        <View>
          {backLink}
          <BillingPage session={props.session} />
        </View>
      );
    case "tokenUsage":
      return (
        <View>
          {backLink}
          <TokenUsagePage session={props.session} activeRegion={props.activeRegion} />
        </View>
      );
    case "tokenLimits":
      return (
        <View>
          {backLink}
          <TokenLimitsPage session={props.session} activeRegion={props.activeRegion} />
        </View>
      );
    case "guestMicIdle":
      return (
        <View>
          {backLink}
          <GuestMicIdlePage session={props.session} activeRegion={props.activeRegion} />
        </View>
      );
    case "branchTimezone":
      return (
        <View>
          {backLink}
          <BranchTimezonePage session={props.session} activeRegion={props.activeRegion} />
        </View>
      );
    case "recycle":
      return (
        <View style={s.card}>
          {backLink}
          <Text style={s.cardTitle}>{menu.viewTitle}</Text>
          <Text style={s.muted}>{menu.recycleDescription}</Text>
          {menu.archiveError ? <Text style={s.error}>{menu.archiveError}</Text> : null}
          {menu.recycleEmptyText ? <Text style={s.muted}>{menu.recycleEmptyText}</Text> : null}
          {menu.recycleChats.map((chat) => (
            <View key={chat.id} style={s.settingsItem}>
              <View style={s.settingsItemText}>
                <Text style={s.settingsItemTitle}>{t("回收聊天")}</Text>
                <Text style={s.muted}>{[chat.previewText, ...chat.meta].join(" · ")}</Text>
              </View>
            </View>
          ))}
          {menu.recycleTasks.map((task) => (
            <ArchiveTaskRow key={task.id} task={task} />
          ))}
        </View>
      );
    case "completed":
      return (
        <View style={s.card}>
          {backLink}
          <Text style={s.cardTitle}>{menu.viewTitle}</Text>
          <Text style={s.muted}>{menu.completedDescription}</Text>
          {menu.canPurge ? (
            <Pressable
              style={[s.settingsItem, menu.purgeDisabled ? s.buttonDisabled : null]}
              disabled={menu.purgeDisabled}
              onPress={() => void menu.purgeCompleted()}
            >
              <Text style={s.settingsItemTitle}>{t("清除已完成库")}</Text>
            </Pressable>
          ) : null}
          {menu.archiveError ? <Text style={s.error}>{menu.archiveError}</Text> : null}
          {menu.completedEmptyText ? <Text style={s.muted}>{menu.completedEmptyText}</Text> : null}
          {menu.completedTasks.map((task) => (
            <ArchiveTaskRow key={task.id} task={task} />
          ))}
        </View>
      );
    default:
      return (
        <View style={s.card}>
          <Text style={s.cardTitle}>{menu.title}</Text>
          <Text style={s.muted}>{menu.subtitle}</Text>
          {menu.items.map((item) => (
            <Pressable key={item.id} style={s.settingsItem} onPress={() => menu.open(item.id)}>
              <View style={s.settingsItemText}>
                <Text style={s.settingsItemTitle}>{item.title}</Text>
                {item.subtitle ? <Text style={s.muted}>{item.subtitle}</Text> : null}
              </View>
              <Text style={s.muted}>›</Text>
            </Pressable>
          ))}
          {menu.footerHint ? <Text style={s.muted}>{menu.footerHint}</Text> : null}
          {props.onLogout ? (
            <Pressable onPress={props.onLogout}>
              <Text style={s.link}>{t("退出登录")}</Text>
            </Pressable>
          ) : null}
        </View>
      );
  }
}
