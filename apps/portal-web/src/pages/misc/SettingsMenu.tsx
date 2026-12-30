import type { ReactNode } from "react";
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

function ArchiveTaskRow(props: { task: ArchiveTaskItem }) {
  const { task } = props;
  return (
    <article className="wx-task-row">
      <div className="wx-task-main">
        <div className="wx-task-title">
          <strong>{task.title}</strong>
          <span className="wx-task-status">{task.statusText}</span>
        </div>
        {task.meta.length > 0 ? (
          <div className="wx-task-meta">
            {task.meta.map((item) => (
              <span key={item}>{item}</span>
            ))}
          </div>
        ) : null}
        {task.summary ? <p className="wx-task-summary">{task.summary}</p> : null}
      </div>
    </article>
  );
}

/**
 * 设置菜单（网页版）。菜单项/角色规则/回收站/已完成库逻辑均来自 useSettingsMenu。
 * 「组织与账号」页由别的模块负责，通过 renderOrg 注入。
 */
export function SettingsMenu(props: {
  session: Session;
  activeRegion?: string;
  onLogout?: () => void;
  renderOrg?: (activeRegion: string | undefined) => ReactNode;
}) {
  const menu = useSettingsMenu(props.session, props.activeRegion);

  const backButton = (
    <button type="button" className="linkish" onClick={menu.back}>
      {t("← 返回设置")}
    </button>
  );

  switch (menu.view) {
    case "personal":
      return <PersonalSettingsPanel session={props.session} onBack={menu.back} />;
    case "home":
      return (
        <>
          {backButton}
          <HomePage session={props.session} />
        </>
      );
    case "org":
      return (
        <>
          {backButton}
          {props.renderOrg ? props.renderOrg(props.activeRegion) : null}
        </>
      );
    case "rooms":
      return (
        <>
          {backButton}
          <RoomsPage session={props.session} />
        </>
      );
    case "policy":
      return (
        <>
          {backButton}
          <ServicePolicyPage session={props.session} activeRegion={props.activeRegion} />
        </>
      );
    case "finance":
      return (
        <>
          {backButton}
          <FinancePage session={props.session} />
        </>
      );
    case "billing":
      return (
        <>
          {backButton}
          <BillingPage session={props.session} />
        </>
      );
    case "tokenUsage":
      return (
        <>
          {backButton}
          <TokenUsagePage session={props.session} activeRegion={props.activeRegion} />
        </>
      );
    case "tokenLimits":
      return (
        <>
          {backButton}
          <TokenLimitsPage session={props.session} activeRegion={props.activeRegion} />
        </>
      );
    case "guestMicIdle":
      return (
        <>
          {backButton}
          <GuestMicIdlePage session={props.session} activeRegion={props.activeRegion} />
        </>
      );
    case "branchTimezone":
      return (
        <>
          {backButton}
          <BranchTimezonePage session={props.session} activeRegion={props.activeRegion} />
        </>
      );
    case "recycle":
      return (
        <>
          {backButton}
          <h2>{menu.viewTitle}</h2>
          <p className="muted">{menu.recycleDescription}</p>
          {menu.archiveError ? <p className="error">{menu.archiveError}</p> : null}
          {menu.recycleEmptyText ? <p className="muted">{menu.recycleEmptyText}</p> : null}
          {menu.recycleChats.map((chat) => (
            <article key={chat.id} className="wx-task-row">
              <div className="wx-task-main">
                <strong>{t("回收聊天")}</strong>
                <p className="wx-task-summary">{chat.previewText}</p>
                {chat.meta.length > 0 ? (
                  <div className="wx-task-meta">
                    {chat.meta.map((item) => (
                      <span key={item}>{item}</span>
                    ))}
                  </div>
                ) : null}
              </div>
            </article>
          ))}
          {menu.recycleTasks.map((task) => (
            <ArchiveTaskRow key={task.id} task={task} />
          ))}
        </>
      );
    case "completed":
      return (
        <>
          {backButton}
          <h2>{menu.viewTitle}</h2>
          <p className="muted">{menu.completedDescription}</p>
          {menu.canPurge ? (
            <button
              type="button"
              className="primary"
              disabled={menu.purgeDisabled}
              onClick={() => void menu.purgeCompleted()}
            >
              {t("清除已完成库")}
            </button>
          ) : null}
          {menu.archiveError ? <p className="error">{menu.archiveError}</p> : null}
          {menu.completedEmptyText ? <p className="muted">{menu.completedEmptyText}</p> : null}
          {menu.completedTasks.map((task) => (
            <ArchiveTaskRow key={task.id} task={task} />
          ))}
        </>
      );
    default:
      return (
        <>
          <h2>{menu.title}</h2>
          <p className="muted">{menu.subtitle}</p>
          <div className="settings-menu">
            {menu.items.map((item) => (
              <button
                key={item.id}
                type="button"
                className="settings-item"
                onClick={() => menu.open(item.id)}
              >
                <span>
                  <strong>{item.title}</strong>
                  {item.subtitle ? (
                    <>
                      <br />
                      <span className="muted">{item.subtitle}</span>
                    </>
                  ) : null}
                </span>
                <span className="muted">›</span>
              </button>
            ))}
          </div>
          {menu.footerHint ? <p className="muted">{menu.footerHint}</p> : null}
          {props.onLogout ? (
            <button type="button" className="primary" onClick={props.onLogout}>
              {t("退出登录")}
            </button>
          ) : null}
        </>
      );
  }
}
