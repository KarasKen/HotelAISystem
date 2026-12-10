import { useState } from "react";
import { loadClientEnv } from "@hotel/config";
import { AppShell } from "@hotel/ui";
import { OrganizationPage } from "./features/organization/OrganizationPage";
import { RoomDevicePage } from "./features/room-device/RoomDevicePage";
import { ConfigurationPage } from "./features/configuration/ConfigurationPage";
import { WorkbenchShell } from "./features/workspaces/WorkbenchShell";
import { FinanceSummary } from "./features/finance/FinanceSummary";
import { LlmProvidersPage } from "./features/llm/LlmProvidersPage";

const clientEnv = loadClientEnv({
  API_BASE_URL: import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000",
});

type Page = "org" | "rooms" | "config" | "workbench" | "finance" | "llm";

export function App() {
  const [page, setPage] = useState<Page>("workbench");
  const role = "hotel_owner" as const;
  return (
    <AppShell title="管理后台" subtitle={`API ${clientEnv.API_BASE_URL}`}>
      <nav>
        {(["org", "rooms", "config", "workbench", "finance", "llm"] as Page[]).map((p) => (
          <button key={p} type="button" onClick={() => setPage(p)}>{p}</button>
        ))}
      </nav>
      {page === "org" && <OrganizationPage role={role} onDisableConfirm={() => undefined} />}
      {page === "rooms" && <RoomDevicePage />}
      {page === "config" && <ConfigurationPage />}
      {page === "workbench" && <WorkbenchShell role={role} />}
      {page === "finance" && <FinanceSummary hotelId="demo-hotel" enabled={role === "hotel_owner"} />}
      {page === "llm" && <LlmProvidersPage />}
    </AppShell>
  );
}
