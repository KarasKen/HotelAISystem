import { useMemo, useState } from "react";
import { loadClientEnv } from "@hotel/config";
import { PadChat, type PadUiState } from "./features/chat/PadChat";
import { RoomTicker } from "./features/task-progress/RoomTicker";

const clientEnv = loadClientEnv({
  API_BASE_URL: import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000",
});

export function App() {
  const [state, setState] = useState<PadUiState>("ready");
  const notices = useMemo(
    () => [
      { id: "svc-1", kind: "service" as const, text: "客房清扫 · 已派遣·待接单" },
      { id: "hotel-1", kind: "hotel" as const, text: "酒店通知：23:00–07:00 请保持安静" },
    ],
    [],
  );

  return (
    <div className="pad-guest-shell">
      <header className="pad-guest-head">
        <div>
          <strong>客房 AI</strong>
          <div className="muted">单页对客 · API {clientEnv.API_BASE_URL}</div>
        </div>
      </header>
      <main className="pad-guest-main">
        <PadChat
          state={state}
          missingSlots={["数量", "送达时间"]}
          confirmSummary="毛巾 x2 · 今晚 21:00"
          knowledgeSource="酒店知识库 v3"
          onSend={() => setState("confirm")}
          onConfirm={() => setState("ready")}
          onEscalate={() => setState("emergency")}
        />
        <aside className="pad-guest-figure" aria-hidden="true">
          <div className="pad-guest-figure-card">
            <span>A</span>
            <em>AI 形象</em>
          </div>
        </aside>
      </main>
      <RoomTicker notices={notices} />
    </div>
  );
}
