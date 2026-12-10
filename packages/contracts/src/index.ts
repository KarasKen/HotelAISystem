/**
 * Shared API contracts scaffold.
 * Domain DTOs and runtime schemas land in C002+.
 */

export const CONTRACTS_PACKAGE = "@hotel/contracts" as const;

export type HealthStatus = "ok" | "degraded" | "down";

export interface HealthResponse {
  status: HealthStatus;
  service: string;
  timestamp: string;
}
