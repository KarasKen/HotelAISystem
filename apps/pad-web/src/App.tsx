import { loadClientEnv } from "@hotel/config";
import { AppShell } from "@hotel/ui";

const clientEnv = loadClientEnv({
  API_BASE_URL: import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000",
});

export function App() {
  return (
    <AppShell
      title="客房 Pad"
      subtitle={`骨架已就绪 · API ${clientEnv.API_BASE_URL}`}
    >
      <p>工程初始化（C001）。业务页面由后续任务接入。</p>
    </AppShell>
  );
}
