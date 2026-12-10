import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, AccountStatus, ConfigLifecycle, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AccessPolicyService } from "../access-control/access-policy.service";
import { AuditActions, AuditService } from "../audit/audit.service";
import { ConfigurationService } from "../configuration/configuration.service";
import { PrismaService } from "../../prisma/prisma.service";

@Injectable()
export class AiConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: AccessPolicyService,
    private readonly audit: AuditService,
    private readonly configs: ConfigurationService,
  ) {}

  async createAi(actor: AuthPrincipal, input: {
    hotel_id: string;
    branch_id: string;
    display_name: string;
    persona_version_id?: string | null;
    knowledge_version_id?: string | null;
    skill_version_id?: string | null;
    customize?: Record<string, unknown>;
  }) {
    // Only branch admin creates AI in own branch (per C013); owner may also for convenience but still stamps creator.
    if (actor.role === AccountRole.BRANCH_ADMIN) {
      if (actor.branch_id !== input.branch_id || actor.hotel_id !== input.hotel_id) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "AI create limited to own branch");
      }
    } else if (actor.role !== AccountRole.HOTEL_OWNER && !this.policies.isPlatformAdmin(actor)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cannot create AI");
    }

    await this.assertPublishedRefs(input.hotel_id, {
      persona_version_id: input.persona_version_id,
      knowledge_version_id: input.knowledge_version_id,
      skill_version_id: input.skill_version_id,
    });

    const hotel = await this.requireHotel(input.hotel_id);
    const ai = await this.prisma.aIInstance.create({
      data: {
        hotelOwnerId: hotel.hotelOwnerId,
        hotelId: hotel.id,
        branchId: input.branch_id,
        displayName: input.display_name,
        role: AccountRole.AI,
        createdByAdminId: actor.account_id,
        personaVersionId: input.persona_version_id ?? null,
        knowledgeVersionId: input.knowledge_version_id ?? null,
        skillVersionId: input.skill_version_id ?? null,
        status: AccountStatus.ACTIVE,
      },
    });

    // Branch customization overlay stored as a draft config kind ai_skill payload marker — not silent template overwrite.
    if (input.customize) {
      await this.configs.createDraft(actor, {
        hotel_owner_id: hotel.hotelOwnerId,
        hotel_id: hotel.id,
        branch_id: input.branch_id,
        kind: "ai_skill",
        payload: {
          name: `ai-custom:${ai.id}`,
          ai_instance_id: ai.id,
          customize: input.customize,
          template_locked: true,
        },
      });
    }

    await this.audit.append({
      actor,
      hotelOwnerId: ai.hotelOwnerId,
      hotelId: ai.hotelId,
      branchId: ai.branchId,
      action: AuditActions.ACCOUNT_GRANT,
      targetType: "AIInstance",
      targetId: ai.id,
      afterSummary: { created_by_admin_id: ai.createdByAdminId },
    });

    return this.aiDto(ai);
  }

  async listAi(actor: AuthPrincipal, query: { hotel_id?: string; branch_id?: string }) {
    const where: {
      hotelOwnerId?: string;
      hotelId?: string;
      branchId?: string;
      createdByAdminId?: string;
    } = {};

    if (this.policies.isPlatformAdmin(actor)) {
      if (query.hotel_id) where.hotelId = query.hotel_id;
      if (query.branch_id) where.branchId = query.branch_id;
    } else if (actor.role === AccountRole.HOTEL_OWNER) {
      where.hotelOwnerId = actor.hotel_owner_id ?? undefined;
      if (query.hotel_id) where.hotelId = query.hotel_id;
      if (query.branch_id) where.branchId = query.branch_id;
    } else if (actor.role === AccountRole.BRANCH_ADMIN) {
      where.branchId = actor.branch_id ?? undefined;
      where.createdByAdminId = actor.account_id;
    } else {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cannot list AI");
    }

    const rows = await this.prisma.aIInstance.findMany({ where, orderBy: { createdAt: "desc" } });
    return { items: rows.map((r) => this.aiDto(r)) };
  }

  async getEffectiveConfig(actor: AuthPrincipal, aiId: string) {
    const ai = await this.prisma.aIInstance.findUnique({ where: { id: aiId } });
    if (!ai) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "AI not found");
    this.assertCanReadAi(actor, ai);

    const [persona, knowledge, skill] = await Promise.all([
      ai.personaVersionId
        ? this.prisma.configVersion.findUnique({ where: { id: ai.personaVersionId } })
        : this.configs.getPublishedSnapshot(ai.hotelId, "ai_persona"),
      ai.knowledgeVersionId
        ? this.prisma.configVersion.findUnique({ where: { id: ai.knowledgeVersionId } })
        : this.configs.getPublishedSnapshot(ai.hotelId, "knowledge"),
      ai.skillVersionId
        ? this.prisma.configVersion.findUnique({ where: { id: ai.skillVersionId } })
        : this.configs.getPublishedSnapshot(ai.hotelId, "ai_skill"),
    ]);

    // Persona is expression-only — never carries permission/service/state-machine overrides.
    const personaPayload =
      persona && "payload" in persona
        ? (persona.payload as Record<string, unknown>)
        : persona && "payload" in (persona as object)
          ? (persona as { payload: Record<string, unknown> }).payload
          : {};

    const skillPayload =
      skill && "payload" in skill ? (skill.payload as Record<string, unknown>) : {};

    if (skillPayload && skill && "status" in skill && skill.status === ConfigLifecycle.DISABLED) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Skill version disabled for new requests");
    }

    return {
      ai_id: ai.id,
      hotel_owner_id: ai.hotelOwnerId,
      hotel_id: ai.hotelId,
      branch_id: ai.branchId,
      created_by_admin_id: ai.createdByAdminId,
      room_id: ai.roomId,
      persona: {
        version_id: ai.personaVersionId,
        // Expression controls only
        style: (personaPayload as { style?: unknown }).style ?? null,
        tone: (personaPayload as { tone?: unknown }).tone ?? null,
        greeting: (personaPayload as { greeting?: unknown }).greeting ?? null,
      },
      knowledge_version_id: ai.knowledgeVersionId,
      skill: {
        version_id: ai.skillVersionId,
        service_codes: (skillPayload as { service_codes?: string[] }).service_codes ?? [],
        knowledge_version_ids:
          (skillPayload as { knowledge_version_ids?: string[] }).knowledge_version_ids ?? [],
      },
      snapshot: {
        ai_id: ai.id,
        branch_id: ai.branchId,
        created_by_admin_id: ai.createdByAdminId,
        persona_version_id: ai.personaVersionId,
        knowledge_version_id: ai.knowledgeVersionId,
        skill_version_id: ai.skillVersionId,
        captured_at: new Date().toISOString(),
      },
    };
  }

  private assertCanReadAi(
    actor: AuthPrincipal,
    ai: { hotelOwnerId: string; branchId: string; createdByAdminId: string },
  ) {
    if (this.policies.isPlatformAdmin(actor)) return;
    if (actor.role === AccountRole.HOTEL_OWNER && actor.hotel_owner_id === ai.hotelOwnerId) return;
    if (
      actor.role === AccountRole.BRANCH_ADMIN &&
      actor.branch_id === ai.branchId &&
      actor.account_id === ai.createdByAdminId
    ) {
      return;
    }
    throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cross-creator AI access denied");
  }

  private async assertPublishedRefs(
    hotelId: string,
    refs: {
      persona_version_id?: string | null;
      knowledge_version_id?: string | null;
      skill_version_id?: string | null;
    },
  ) {
    for (const [label, id] of Object.entries(refs)) {
      if (!id) continue;
      const row = await this.prisma.configVersion.findUnique({ where: { id } });
      if (!row || row.hotelId !== hotelId || row.status !== ConfigLifecycle.PUBLISHED) {
        throw new PersistenceError(
          ErrorReasonCode.VALIDATION_FAILED,
          `${label} must reference published config of this hotel`,
        );
      }
    }
  }

  private async requireHotel(hotelId: string) {
    const hotel = await this.prisma.hotel.findUnique({ where: { id: hotelId } });
    if (!hotel) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Hotel not found");
    return hotel;
  }

  private aiDto(ai: {
    id: string;
    hotelOwnerId: string;
    hotelId: string;
    branchId: string;
    displayName: string;
    createdByAdminId: string;
    roomId: string | null;
    personaVersionId: string | null;
    knowledgeVersionId: string | null;
    skillVersionId: string | null;
    status: string;
  }) {
    return {
      id: ai.id,
      hotel_owner_id: ai.hotelOwnerId,
      hotel_id: ai.hotelId,
      branch_id: ai.branchId,
      display_name: ai.displayName,
      created_by_admin_id: ai.createdByAdminId,
      room_id: ai.roomId,
      persona_version_id: ai.personaVersionId,
      knowledge_version_id: ai.knowledgeVersionId,
      skill_version_id: ai.skillVersionId,
      status: ai.status,
      role: AccountRole.AI,
    };
  }
}
