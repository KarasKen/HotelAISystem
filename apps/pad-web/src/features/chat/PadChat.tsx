import { useState } from "react";

export type PadUiState =
  | "loading"
  | "empty_knowledge"
  | "clarify"
  | "confirm"
  | "create_failed"
  | "offline"
  | "stay_invalid"
  | "ready"
  | "emergency";

const SERVICES = ["客房送物", "客房清洁", "维修报修", "叫醒服务", "咨询问答"] as const;

export function PadChat(props: {
  state: PadUiState;
  missingSlots?: string[];
  confirmSummary?: string;
  knowledgeSource?: string | null;
  onSend: (text: string) => void;
  onConfirm: () => void;
  onEscalate: () => void;
}) {
  const [text, setText] = useState("");
  // 正式对客语音在 portal-web / mobile 的 GuestAiSurface（流式 ASR/TTS）

  if (props.state === "loading") return <p>加载中…</p>;
  if (props.state === "offline") return <p>设备离线，请联系前台人工服务。</p>;
  if (props.state === "stay_invalid") return <p>住次无效，远程服务已停止。</p>;
  if (props.state === "empty_knowledge") return <p>暂无可用知识，请联系前台。</p>;
  if (props.state === "create_failed") return <p>建单失败，请重试或联系人工。</p>;
  if (props.state === "emergency") {
    return (
      <div>
        <p>紧急请求已转人工接管，不会进入普通排队。</p>
        <button type="button" onClick={props.onEscalate}>联系人工</button>
      </div>
    );
  }

  return (
    <section>
      <p>直接告诉我需要什么。快捷服务：</p>
      <ul>
        {SERVICES.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ul>
      {props.state === "clarify" && (
        <div>
          <p>请补充：</p>
          {(props.missingSlots ?? []).map((slot) => (
            <label key={slot}>
              {slot}
              <input name={slot} />
            </label>
          ))}
        </div>
      )}
      {props.state === "confirm" && (
        <div>
          <p>确认摘要：{props.confirmSummary}</p>
          {props.knowledgeSource ? <p>来源：{props.knowledgeSource}</p> : null}
          <button type="button" onClick={props.onConfirm}>确认下单</button>
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          props.onSend(text);
          setText("");
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="输入需求" />
        <button type="submit">发送</button>
        <button type="button" disabled title="请使用 AI 账户登录后的对客单页（GuestAiSurface）">
          语音（见对客单页）
        </button>
      </form>
      <button type="button" onClick={props.onEscalate}>人工入口</button>
    </section>
  );
}
