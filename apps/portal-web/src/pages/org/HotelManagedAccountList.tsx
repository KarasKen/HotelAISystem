import { Fragment } from "react";
import {
  t,
  useOrgAccountList,
  type OrgAccountChildGroupView,
  type OrgAccountGroupView,
  type OrgAccountListState,
  type Session,
} from "@hotel/client-core";
import { Avatar } from "../../Avatar";
import { AccountOrgEditor } from "./AccountOrgEditor";
import { AiAccountEditor } from "./AiAccountEditor";

function AccountRows(props: {
  state: OrgAccountListState;
  rows: OrgAccountGroupView["rows"];
}) {
  const { state, rows } = props;
  return (
    <>
      {rows.map((row) => (
        <Fragment key={row.id}>
          <div className="account-row">
            <div className="account-main">
              <Avatar
                className="account-avatar"
                url={state.avatarUrlOf(row.avatarId)}
                text={row.avatar}
                offline={row.offline}
              />
              <div>
                <strong>{row.title}</strong>
                <p className="muted">{row.subtitle}</p>
                {row.aiSummary ? <p className="muted">{row.aiSummary}</p> : null}
              </div>
            </div>
            <div className="action-strip">
              {row.canEdit ? (
                <button
                  type="button"
                  className="action-chip"
                  disabled={state.busy}
                  onClick={() => state.startEdit(row.account)}
                >
                  {t("编辑")}
                </button>
              ) : null}
              {!row.actionsInEditor && row.canResetPassword ? (
                <button
                  type="button"
                  className="action-chip"
                  disabled={state.busy}
                  onClick={() => void state.resetPassword(row.account)}
                >
                  {t("重置密码")}
                </button>
              ) : null}
              {!row.actionsInEditor && row.canResetCredentials ? (
                <button
                  type="button"
                  className="action-chip"
                  disabled={state.busy}
                  onClick={() => void state.resetCredentials(row.account)}
                >
                  {t("重置账号")}
                </button>
              ) : null}
              {!row.actionsInEditor && row.canDelete ? (
                <button
                  type="button"
                  className="action-chip danger"
                  disabled={state.busy}
                  onClick={() => void state.removeAccount(row.account)}
                >
                  {t("删除")}
                </button>
              ) : null}
              {row.noActions ? <span className="muted">{t("当前账号")}</span> : null}
            </div>
          </div>
          {state.editingId === row.id && row.canEditAi ? (
            <AiAccountEditor
              account={row.account}
              onSaved={state.onEditSaved}
              onClose={state.closeEdit}
            />
          ) : null}
        </Fragment>
      ))}
    </>
  );
}

function ChildGroup(props: {
  state: OrgAccountListState;
  child: OrgAccountChildGroupView;
}) {
  const { state, child } = props;
  return (
    <div className="account-group account-group-nested">
      <button
        type="button"
        className="account-group-head"
        onClick={() => state.toggleGroup(child.key)}
      >
        <strong>
          {child.collapsed ? "▸" : "▾"} {child.title}
        </strong>
        <span className="muted">{t("{count} 人", { count: child.count })}</span>
      </button>
      {child.collapsed ? null : <AccountRows state={state} rows={child.rows} />}
    </div>
  );
}

/** 酒店内账号列表：搜索 / 副总层级分组 / 分页 / 编辑与重置删除 */
export function HotelManagedAccountList(props: {
  session: Session;
  onBack: () => void;
  /** 老板分店模式：只列该分店 */
  branchIdFilter?: string | undefined;
}) {
  const state = useOrgAccountList(props.session, { branchIdFilter: props.branchIdFilter });

  if (state.editingAccount?.can_edit_org) {
    return (
      <AccountOrgEditor
        session={props.session}
        account={state.editingAccount}
        onSaved={state.onEditSaved}
        onClose={state.closeEdit}
        onDeleted={state.onEditSaved}
        resetPassword={state.resetPassword}
        resetCredentials={state.resetCredentials}
        removeAccount={state.removeAccount}
      />
    );
  }

  return (
    <section className="panel">
      <button type="button" className="linkish" onClick={props.onBack}>
        {t("← 返回组织与账号")}
      </button>
      <h2>{state.title}</h2>
      <p className="muted">{state.description}</p>
      {state.extraNote ? <p className="muted">{state.extraNote}</p> : null}
      <label>
        {t("搜索")}
        <input
          value={state.query}
          onChange={(event) => state.setQuery(event.target.value)}
          placeholder={state.searchPlaceholder}
        />
      </label>
      {state.error ? <p className="error">{state.error}</p> : null}
      {state.message ? <p className="muted">{state.message}</p> : null}
      <div className="account-groups">
        {state.groups.map((group) => (
          <div key={group.key} className="account-group">
            <button
              type="button"
              className="account-group-head"
              onClick={() => state.toggleGroup(group.key)}
            >
              <strong>
                {group.collapsed ? "▸" : "▾"} {group.title}
              </strong>
              <span className="muted">{t("{count} 人", { count: group.count })}</span>
            </button>
            {group.collapsed ? null : (
              <>
                <AccountRows state={state} rows={group.rows} />
                {group.children.map((child) => (
                  <ChildGroup key={child.key} state={state} child={child} />
                ))}
              </>
            )}
          </div>
        ))}
        {!state.hasResults ? <p className="muted">{state.emptyText}</p> : null}
      </div>
      {state.hasResults ? (
        <div className="pager">
          <button
            type="button"
            className="linkish"
            disabled={!state.canPrev}
            onClick={state.prevPage}
          >
            {t("上一页")}
          </button>
          <div className="pager-jump">
            <label className="pager-jump-label">
              {t("第")}
              <input
                className="pager-input"
                type="number"
                min={1}
                max={state.totalPages}
                value={state.pageInput}
                onChange={(event) => state.setPageInput(event.target.value)}
                onBlur={() => state.goToPage(state.pageInput)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    state.goToPage(state.pageInput);
                  }
                }}
                aria-label={t("跳转到页码")}
              />
              {t("/ {total} 页", { total: state.totalPages })}
            </label>
            <button type="button" className="linkish" onClick={() => state.goToPage(state.pageInput)}>
              {t("跳转")}
            </button>
            <span className="muted">{t("共 {count} 人", { count: state.totalCount })}</span>
          </div>
          <button
            type="button"
            className="linkish"
            disabled={!state.canNext}
            onClick={state.nextPage}
          >
            {t("下一页")}
          </button>
        </div>
      ) : null}
    </section>
  );
}
