import { useEffect, useState, type FormEvent } from "react";
import { api } from "../../lib/client";

type Row = {
  id: string;
  hotel_owner_id: string;
  login_name: string;
  note: string | null;
  created_at: string;
};

export function TestWhitelistPage() {
  const [items, setItems] = useState<Row[]>([]);
  const [loginName, setLoginName] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function reload() {
    const res = await api.request<{ items: Row[] }>("GET", "/v1/admin/test-whitelist");
    setItems(res.items ?? []);
  }

  useEffect(() => {
    void reload().catch((err: unknown) => setError(err instanceof Error ? err.message : "加载失败"));
  }, []);

  async function add(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.request("POST", "/v1/admin/test-whitelist", {
        body: { login_name: loginName.trim(), note: note.trim() || undefined },
      });
      setLoginName("");
      setNote("");
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "添加失败");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    setError(null);
    try {
      await api.request("DELETE", `/v1/admin/test-whitelist/${id}`);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "移除失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <h2>测试白名单</h2>
      <p className="muted">加入白名单的酒店老板账号不用检查绑卡、余额和扣款，可直接使用平台。其他账号没绑卡、没余额或扣款失败时不能使用。</p>
      <form className="row" onSubmit={(event) => void add(event)}>
        <label>
          酒店老板账号 / 邮箱 / 手机号
          <input value={loginName} onChange={(e) => setLoginName(e.target.value)} required />
        </label>
        <label>
          备注
          <input value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="submit" disabled={busy}>
          加入白名单
        </button>
      </form>
      {error ? <p className="error">{error}</p> : null}
      {items.length === 0 ? <p className="muted">还没有测试账户。</p> : null}
      {items.map((row) => (
        <div key={row.id} className="row">
          <span>
            {row.login_name}
            {row.note ? ` · ${row.note}` : ""}
          </span>
          <button type="button" className="secondary" disabled={busy} onClick={() => void remove(row.id)}>
            移出
          </button>
        </div>
      ))}
    </section>
  );
}
