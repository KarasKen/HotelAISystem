import { useState } from "react";
import { loadClientEnv } from "@hotel/config";
import { AppShell } from "@hotel/ui";
import { PadChat, type PadUiState } from "./features/chat/PadChat";
import { TaskProgress } from "./features/task-progress/TaskProgress";

const clientEnv = loadClientEnv({
  API_BASE_URL: import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000",
});

export function App() {
  const [state, setState] = useState<PadUiState>("ready");
  return (
    <AppShell title="客房 Pad" subtitle={`API ${clientEnv.API_BASE_URL}`}>
      <PadChat
        state={state}
        missingSlots={["数量", "送达时间"]}
        confirmSummary="毛巾 x2 · 今晚 21:00"
        knowledgeSource="酒店知识库 v3"
        onSend={() => setState("confirm")}
        onConfirm={() => setState("ready")}
        onEscalate={() => setState("emergency")}
      />
      <TaskProgress
        taskId="demo-task"
        status="awaiting_guest_confirm"
        timeline={[
          { event_id: "e1", status: "created", at: "10:00" },
          { event_id: "e1", status: "created", at: "10:00" },
          { event_id: "e2", status: "accepted", at: "10:05" },
        ]}
        stayActive
        deviceOnline
        onConfirmDone={() => undefined}
        onUnresolved={() => undefined}
        onHuman={() => setState("emergency")}
      />
    </AppShell>
  );
}
