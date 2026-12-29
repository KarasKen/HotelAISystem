import { t, useOrgHotelAccounts, type Session } from "@hotel/client-core";

/** 平台角色：全部酒店账号总览（只读表格） */
export function HotelAccountsPanel(props: { session: Session }) {
  const state = useOrgHotelAccounts(props.session);
  return (
    <section className="panel">
      <h2>{state.title}</h2>
      <p className="muted">{state.description}</p>
      {state.loading ? <p>{t("加载中…")}</p> : null}
      {state.error ? <p className="error">{state.error}</p> : null}
      {!state.loading && !state.error ? (
        <table>
          <thead>
            <tr>
              <th>{t("姓名")}</th>
              <th>{t("登录账号")}</th>
              <th>{t("角色")}</th>
              <th>{t("酒店")}</th>
              <th>{t("酒店 ID")}</th>
              <th>{t("分店")}</th>
              <th>{t("状态")}</th>
            </tr>
          </thead>
          <tbody>
            {state.rows.map((row) => (
              <tr key={row.id}>
                <td>{row.name}</td>
                <td>{row.loginName}</td>
                <td>{row.roleText}</td>
                <td>{row.hotelText}</td>
                <td>{row.publicHotelId}</td>
                <td>{row.branchText}</td>
                <td>{row.statusText}</td>
              </tr>
            ))}
            {state.rows.length === 0 ? (
              <tr>
                <td colSpan={7}>{state.emptyText}</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}
