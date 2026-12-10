import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole } from "@hotel/domain";
import { maskGuestLabel, serializeForRole } from "../../common/serialization/sensitive-fields";

@Injectable()
export class PrivacyService {
  projectTask(actor: AuthPrincipal, task: Record<string, unknown>) {
    const base = serializeForRole(actor, { ...task });
    if (typeof base.guest_label === "string") {
      base.guest_label = maskGuestLabel(base.guest_label, actor.role);
    }
    if (actor.role === AccountRole.STAFF || actor.role === AccountRole.GUEST) {
      delete base.config_snapshot;
    }
    return base;
  }

  projectMessage(actor: AuthPrincipal, message: Record<string, unknown>) {
    return serializeForRole(actor, message);
  }

  projectFinance(actor: AuthPrincipal, finance: Record<string, unknown> | null) {
    if (!finance) return null;
    return serializeForRole(actor, finance);
  }
}
