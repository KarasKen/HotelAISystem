export function OrganizationPage(props: {
  role: "hotel_owner" | "branch_admin" | "staff";
  branchName?: string;
  onDisableConfirm: (accountId: string) => void;
}) {
  if (props.role === "staff") {
    return <p>服务员无账号创建入口。</p>;
  }
  return (
    <section>
      <h2>组织与账号</h2>
      {props.role === "hotel_owner" ? (
        <p>老板总控：可切换分店，查看全部管理员 / AI / 服务员与审计。</p>
      ) : (
        <p>分店管理员（{props.branchName ?? "本店"}）：仅本分店且本人创建的 AI/账号。</p>
      )}
      {props.role === "branch_admin" && (
        <div>
          <button type="button">创建 AI</button>
          <button type="button">创建服务员</button>
        </div>
      )}
      <p>子运营界面不提供新增子运营或修改上级入口。</p>
      <button
        type="button"
        onClick={() => {
          if (window.confirm("确认停用该账号？此为二次确认，权限仍由服务端校验。")) {
            props.onDisableConfirm("account_demo");
          }
        }}
      >
        停用账号（二次确认）
      </button>
    </section>
  );
}
