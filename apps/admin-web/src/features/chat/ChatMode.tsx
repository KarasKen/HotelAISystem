export function ChatMode(props: { role: "hotel_owner" | "branch_admin" }) {
  return (
    <section>
      <h2>聊天（微信式）</h2>
      <p>范围：{props.role === "hotel_owner" ? "跨分店全部联系人" : "分店+创建者范围"}</p>
      <ul>
        <li>Room AI A · 未读 2 · 刚刚</li>
        <li>Staff A · 未读 0 · 10:00</li>
      </ul>
      <p>新消息按服务端排序置顶；断线后走 REST 快照恢复。</p>
    </section>
  );
}
