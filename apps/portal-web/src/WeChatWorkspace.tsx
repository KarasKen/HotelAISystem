import type { Session } from "@hotel/client-core";
import { t, tk, useChatWorkspace, type ChatTab } from "@hotel/client-core";
import { Avatar } from "./Avatar";
import { ChatPane } from "./chat/ChatPane";
import { TaskBoard } from "./chat/TaskBoard";
import { SettingsMenu } from "./pages/misc/SettingsMenu";
import { OrgPage } from "./pages/org/OrgPage";

const TABS: ReadonlyArray<{ id: ChatTab; label: string }> = [
  { id: "messages", label: tk("消息") },
  { id: "contacts", label: tk("通讯录") },
  { id: "tasks", label: tk("任务") },
  { id: "settings", label: tk("设置") },
];

export function WeChatWorkspace(props: { session: Session; onLogout: () => void }) {
  const { session } = props;
  const ws = useChatWorkspace(session);

  const regionMenu = ws.regionOpen ? (
    <div className="wx-region-menu" role="menu">
      {ws.regionOptions.map((option) => (
        <button
          key={option.id}
          type="button"
          className={option.active ? "active" : ""}
          onClick={() => ws.chooseRegion(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  ) : null;

  function badgeFor(id: ChatTab) {
    if (id === "messages" && ws.unreadBadge) return <span className="wx-badge">{ws.unreadBadge}</span>;
    if (id === "tasks" && ws.openTaskBadge) return <span className="wx-badge">{ws.openTaskBadge}</span>;
    return null;
  }

  return (
    <div className={`wx-shell tab-${ws.tab} ${ws.chatOpen ? "chat-open" : ""}`} data-channel="web">
      <aside className="wx-rail">
        <div className="wx-region">
          <button
            type="button"
            className="wx-me"
            title={`${session.displayName} · ${ws.regionLabel}`}
            aria-label={t("切换区域")}
            aria-expanded={ws.regionOpen}
            onClick={ws.toggleRegionMenu}
          >
            <Avatar className="wx-me-avatar" url={ws.meAvatarUrl} text={ws.meText} />
          </button>
          <span className="wx-region-label">{ws.regionLabel}</span>
          {regionMenu}
        </div>
        <div className="wx-channel">{t("网页版")}</div>
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={ws.tab === item.id ? "active" : ""}
            onClick={() => ws.selectTab(item.id)}
          >
            {t(item.label)}
            {badgeFor(item.id)}
          </button>
        ))}
      </aside>

      <section className="wx-list">
        <header className="wx-list-head">
          <div>
            <strong>{ws.listTitle}</strong>
            <div className="muted">
              {ws.roleText} · {ws.regionLabel}
            </div>
            <div className="wx-region wx-region-mobile">
              <button type="button" className="wx-region-switch" aria-label={t("切换区域")} onClick={ws.toggleRegionMenu}>
                {t("切换区域")}
              </button>
              {regionMenu}
            </div>
          </div>
        </header>
        {ws.showSearch ? (
          <input
            className="wx-search"
            value={ws.query}
            onChange={(event) => ws.setQuery(event.target.value)}
            placeholder={ws.searchPlaceholder}
          />
        ) : null}
        {ws.tab === "messages" && ws.isOwner ? (
          <div className="wx-modes">
            <button type="button" className={!ws.ownerHideAi ? "active" : ""} onClick={() => ws.setOwnerHideAi(false)}>
              {t("全部消息")}
            </button>
            <button type="button" className={ws.ownerHideAi ? "active" : ""} onClick={() => ws.setOwnerHideAi(true)}>
              {t("隐藏 AI 消息")}
            </button>
          </div>
        ) : null}
        {ws.error ? <p className="error wx-error">{ws.error}</p> : null}

        {ws.tab === "messages" ? (
          <ul className="wx-rows">
            {ws.sessions.map((row) => (
              <li key={row.key}>
                <button type="button" className={row.pinned ? "pinned" : ""} onClick={() => void ws.openSession(row.session)}>
                  <Avatar
                    className={`wx-avatar ${row.roleClass}`}
                    url={ws.avatarUrlOf(row.avatarId)}
                    text={row.avatarText}
                    gray={row.closed}
                    offline={row.offline}
                    title={row.closed ? t("未开放住次") : undefined}
                  />
                  <span className="wx-row-main">
                    <span className="wx-row-top">
                      <strong>{row.title}</strong>
                      <time>{row.timeLabel}</time>
                    </span>
                    <span className={`wx-row-sub ${row.isAi ? "ai-preview" : ""}`}>
                      {row.pinned ? t("置顶 · {title}", { title: row.preview }) : row.preview}
                    </span>
                  </span>
                  {row.unread > 0 ? <span className="wx-badge">{row.unread}</span> : null}
                </button>
                <button
                  type="button"
                  className={`wx-pin ${row.userPinned ? "active" : ""}`}
                  title={row.userPinned ? t("取消置顶") : t("置顶")}
                  aria-label={row.userPinned ? t("取消置顶") : t("置顶")}
                  onClick={(event) => {
                    event.stopPropagation();
                    ws.togglePin(row.key);
                  }}
                >
                  {row.userPinned ? t("取消置顶") : t("置顶")}
                </button>
              </li>
            ))}
            {ws.sessions.length === 0 ? <li className="muted wx-empty">{t("还没有会话。到通讯录点开头像即可聊天。")}</li> : null}
          </ul>
        ) : null}

        {ws.tab === "contacts" ? (
          <div>
            <div className="wx-modes">
              <button type="button" className={ws.contactMode === "all" ? "active" : ""} onClick={() => ws.setContactMode("all")}>
                {t("全员")}
              </button>
              <button type="button" className={ws.contactMode === "branch" ? "active" : ""} onClick={() => ws.setContactMode("branch")}>
                {t("分店模式")}
              </button>
            </div>
            <p className="muted wx-empty">{t("群聊只包含人员账号，用于人员沟通。AI 账号以联系人形式出现。")}</p>
            {ws.groups.map((row) => (
              <button key={row.key} type="button" className="wx-contact" onClick={() => void ws.openSession(row.session)}>
                <span className="wx-avatar group">{t("群")}</span>
                <span>
                  <strong>{row.title}</strong>
                  <em>{t("人员群")}</em>
                </span>
              </button>
            ))}
            {ws.contactGroups.map((group) => (
              <div key={group.title}>
                <div className="wx-group-title">{group.title}</div>
                {group.items.map((row) => (
                  <button
                    key={row.key}
                    type="button"
                    className={`wx-contact${row.closed ? " closed" : ""}`}
                    onClick={() => void ws.openPerson(row.person)}
                  >
                    <Avatar
                      className={`wx-avatar ${row.roleClass}`}
                      url={ws.avatarUrlOf(row.avatarId)}
                      text={row.avatarText}
                      gray={row.closed}
                      offline={row.offline}
                      title={row.closed ? t("未开放住次") : undefined}
                    />
                    <span>
                      <strong>{row.name}</strong>
                      <em>{row.subtitle}</em>
                    </span>
                    {row.unread > 0 ? <span className="wx-badge">{row.unreadLabel}</span> : null}
                  </button>
                ))}
              </div>
            ))}
          </div>
        ) : null}

        {ws.tab === "tasks" ? <p className="muted wx-empty">{t("按状态查看当前可见任务。")}</p> : null}
      </section>

      <section className="wx-main">
        {ws.tab === "messages" && ws.chat ? <ChatPane ws={ws} /> : null}

        {ws.tab === "messages" && !ws.chat ? (
          <div className="wx-placeholder">
            <h2>{t("消息")}</h2>
            <p>{t("点开左侧会话或通讯录里的头像，即可聊天并沟通任务。")}</p>
            <p className="muted">{t("AI 会话预览聊天内容；任务请到任务模块查看。老板可选择隐藏 AI 消息。")}</p>
          </div>
        ) : null}

        {ws.tab === "contacts" ? (
          <div className="wx-placeholder">
            <h2>{t("通讯录")}</h2>
            <p>{t("每个账号都像一位联系人。点开头像进入聊天。")}</p>
            <p className="muted">{t("老板 / 经理 / 前台进入客房 AI 会话后，可下达开放与退房指令。")}</p>
          </div>
        ) : null}

        {ws.tab === "tasks" ? <TaskBoard ws={ws} /> : null}

        {ws.tab === "settings" ? (
          <div className="wx-settings">
            <SettingsMenu
              session={session}
              activeRegion={ws.region}
              onLogout={props.onLogout}
              renderOrg={(activeRegion) => (
                <OrgPage session={session} {...(activeRegion ? { activeRegion } : {})} />
              )}
            />
          </div>
        ) : null}
      </section>

      <nav className="wx-tabs">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={ws.tab === item.id ? "active" : ""}
            onClick={() => ws.selectTab(item.id, { closeChat: true })}
          >
            {t(item.label)}
            {badgeFor(item.id)}
          </button>
        ))}
      </nav>
    </div>
  );
}
