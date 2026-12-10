import { loadClientEnv } from "@hotel/config";
import { AppShell } from "@hotel/ui";
import { AlertPanel } from "./features/alerts/AlertPanel";

const clientEnv = loadClientEnv({
  API_BASE_URL: import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000",
});

export function App() {
  return (
    <AppShell title="前台屏" subtitle={`API ${clientEnv.API_BASE_URL}`}>
      <AlertPanel
        alerts={[
          {
            event_id: "n1",
            task_id: "t1",
            title: "新任务",
            priority: "normal",
            sanitized_body: "房间 A101 · 送物（已脱敏）",
          },
        ]}
        onAck={() => undefined}
        onOpenWorkbench={() => undefined}
      />
    </AppShell>
  );
}
