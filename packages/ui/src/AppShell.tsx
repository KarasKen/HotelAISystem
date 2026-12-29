import type { ReactNode } from "react";

export interface AppShellProps {
  title: string;
  subtitle?: string;
  children?: ReactNode;
}

/** Minimal shared shell — no business UI until product tasks land. */
export function AppShell({ title, subtitle, children }: AppShellProps) {
  return (
    <div
      style={{
        minHeight: "100vh",
        margin: 0,
        fontFamily:
          '"IBM Plex Sans", "Noto Sans SC", system-ui, -apple-system, sans-serif',
        background:
          "radial-gradient(1200px 600px at 10% -10%, #dce9f5 0%, transparent 55%), linear-gradient(160deg, #f7f4ef 0%, #e8eef5 100%)",
        color: "#1a2330",
      }}
    >
      <main style={{ maxWidth: 720, margin: "0 auto", padding: "4rem 1.5rem" }}>
        <p style={{ letterSpacing: "0.08em", textTransform: "uppercase", opacity: 0.7 }}>
          HotelAISystem
        </p>
        <h1 style={{ fontSize: "2.25rem", margin: "0.5rem 0 0.75rem" }}>{title}</h1>
        {subtitle ? <p style={{ marginTop: 0, opacity: 0.8 }}>{subtitle}</p> : null}
        {children}
      </main>
    </div>
  );
}
