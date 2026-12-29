import { AccountRole } from "@hotel/domain";
import type { AuthPrincipal } from "@hotel/contracts";

const FINANCE_KEYS = new Set(["points_balance", "money_balance_cents", "money_balance", "points", "balance"]);

/** Response whitelist serializer — strips finance fields unless owner/capability. */
export function serializeForRole<T extends Record<string, unknown>>(
  actor: AuthPrincipal | null | undefined,
  payload: T,
): T {
  const canSeeFinance =
    !!actor &&
    (actor.role === AccountRole.HOTEL_OWNER ||
      actor.capabilities.includes("view_points") ||
      actor.capabilities.includes("view_balance"));

  return stripDeep(payload, canSeeFinance) as T;
}

function stripDeep(value: unknown, keepFinance: boolean): unknown {
  if (Array.isArray(value)) return value.map((v) => stripDeep(v, keepFinance));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (!keepFinance && FINANCE_KEYS.has(k)) continue;
      out[k] = stripDeep(v, keepFinance);
    }
    return out;
  }
  return value;
}

export function maskGuestLabel(label: string | null | undefined, role: string): string | null {
  if (!label) return null;
  if (role === AccountRole.HOTEL_OWNER || role === AccountRole.BRANCH_ADMIN) return label;
  if (label.length <= 1) return "*";
  return `${label[0]}***`;
}
