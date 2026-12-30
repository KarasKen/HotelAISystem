import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { PrismaService } from "../../prisma/prisma.service";
import { canAccessBranch } from "../access-control/branch-scope";
import { AuditActions, AuditService } from "../audit/audit.service";
import type { LlmUsageContext } from "../llm/llm-usage";
import { safeBranchTimeZone, startOfZonedDay } from "../../common/timezone";

const AI_KINDS = ["room", "front_desk", "broadcast"] as const;
type AiKind = (typeof AI_KINDS)[number];

const KIND_LABEL: Record<AiKind, string> = {
  room: "客房 AI",
  front_desk: "前台 AI",
  broadcast: "播报 AI",
};

/** 每日上限最大值，避免误填把整数撑爆 */
const MAX_DAILY_LIMIT = 1_000_000_000;

export const AI_DAILY_TOKEN_LIMIT_REASON = "ai_daily_token_limit";

export type TokenLimitQuery = {
  hotel_id?: string;
  branch_id?: string;
};

export type TokenLimitUpdateBody = {
  unlimited?: boolean;
  daily_limit?: number | null;
};

type LimitRole = "owner" | "vp" | "manager";

type LimitScope = {
  hotelId: string;
  /** 只看某一分店时有值；此时三档都能确定，实际生效值是精确的 */
  branchId: string | null;
  /** 该分店的管辖副总 */
  branchVpId: string | null;
  view: "branch" | "vp_region" | "hotel";
  label: string;
};

type LimitRow = { setterRole: string; scopeId: string; aiKind: string; dailyLimit: number | null };

@Injectable()
export class TokenLimitService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** 调用挂到某个 AI 时，该 AI 今日用量达到其类型的生效上限则拒绝继续打模型 */
  async assertUsage(ctx?: LlmUsageContext | null) {
    const aiInstanceId = ctx?.aiInstanceId?.trim();
    if (!aiInstanceId) return;
    await this.assertAiDailyLimit(aiInstanceId);
  }

  async assertAiDailyLimit(aiInstanceId: string) {
    const ai = await this.prisma.aIInstance.findUnique({
      where: { id: aiInstanceId },
      select: {
        id: true,
        hotelId: true,
        branchId: true,
        kind: true,
        branch: { select: { managedByAccountId: true, timezone: true } },
      },
    });
    if (!ai || !isAiKind(ai.kind)) return;
    const effective = await this.effectiveFor(ai.hotelId, ai.branchId, ai.branch.managedByAccountId, ai.kind);
    if (effective == null) return;
    const used = await this.todayUsed(aiInstanceId, safeBranchTimeZone(ai.branch.timezone));
    if (used < effective) return;
    throw new PersistenceError(ErrorReasonCode.RATE_LIMITED, "该 AI 今日 Token 已达上限", {
      reason: AI_DAILY_TOKEN_LIMIT_REASON,
      ai_instance_id: ai.id,
      ai_kind: ai.kind,
      used,
      limit: effective,
    });
  }

  async list(actor: AuthPrincipal, query: TokenLimitQuery) {
    const scope = await this.resolveScope(actor, query);
    const myRole = limitRoleOf(actor.role)!;
    const scopeIds = [scope.hotelId];
    if (scope.branchId) scopeIds.push(scope.branchId);
    if (scope.branchVpId) scopeIds.push(scope.branchVpId);
    if (actor.role === AccountRole.HOTEL_VP) scopeIds.push(actor.account_id);
    const rows = await this.prisma.aiKindTokenLimit.findMany({
      where: { hotelId: scope.hotelId, scopeId: { in: scopeIds } },
      select: { setterRole: true, scopeId: true, aiKind: true, dailyLimit: true },
    });
    const pick = (role: LimitRole, scopeId: string | null, kind: AiKind) =>
      scopeId ? findLimit(rows, role, scopeId, kind) : null;

    const exact = scope.view === "branch";
    const vpScopeId = exact ? scope.branchVpId : actor.role === AccountRole.HOTEL_VP ? actor.account_id : null;
    const items = AI_KINDS.map((kind) => {
      const owner = pick("owner", scope.hotelId, kind);
      const vp = pick("vp", vpScopeId, kind);
      const manager = exact ? pick("manager", scope.branchId, kind) : null;
      const mine =
        myRole === "owner"
          ? owner
          : myRole === "vp"
            ? pick("vp", actor.account_id, kind)
            : pick("manager", actor.branch_id ?? null, kind);
      return {
        ai_kind: kind,
        ai_kind_label: KIND_LABEL[kind],
        owner_limit: owner,
        vp_limit: vp,
        vp_varies: !exact && actor.role !== AccountRole.HOTEL_VP,
        manager_limit: manager,
        manager_varies: !exact,
        my_limit: mine,
        effective_exact: exact,
        effective_limit: exact ? minLimit(owner, vp, manager) : null,
      };
    });
    return {
      scope: { view: scope.view, label: scope.label, hotel_id: scope.hotelId, branch_id: scope.branchId },
      my_role: myRole,
      items,
    };
  }

  async update(actor: AuthPrincipal, kindParam: string, query: TokenLimitQuery, body: TokenLimitUpdateBody) {
    if (!isAiKind(kindParam)) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "AI 类型只能是客房 AI、前台 AI 或播报 AI");
    }
    const kind = kindParam;
    const scope = await this.resolveScope(actor, query);
    const myRole = limitRoleOf(actor.role)!;
    const scopeId =
      myRole === "owner" ? scope.hotelId : myRole === "vp" ? actor.account_id : actor.branch_id;
    if (!scopeId) throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "缺少设置范围");
    const next = parseLimitBody(body);

    const where = { setterRole_scopeId_aiKind: { setterRole: myRole, scopeId, aiKind: kind } };
    const before = await this.prisma.aiKindTokenLimit.findUnique({ where, select: { dailyLimit: true } });
    const saved = await this.prisma.aiKindTokenLimit.upsert({
      where,
      create: {
        hotelId: scope.hotelId,
        setterRole: myRole,
        scopeId,
        aiKind: kind,
        dailyLimit: next,
        updatedByAccountId: actor.account_id,
      },
      update: { dailyLimit: next, updatedByAccountId: actor.account_id },
      select: { id: true },
    });

    await this.audit.append({
      actor,
      hotelId: scope.hotelId,
      branchId: myRole === "manager" ? scopeId : null,
      action: AuditActions.CONFIG_PUBLISH,
      targetType: "AiKindTokenLimit",
      targetId: saved.id,
      beforeSummary: { ai_kind: kind, role: myRole, daily_token_limit: before?.dailyLimit ?? null },
      afterSummary: { ai_kind: kind, role: myRole, daily_token_limit: next, unlimited: next == null },
      reason: "ai.daily_token_limit",
    });

    return this.list(actor, query);
  }

  private async effectiveFor(hotelId: string, branchId: string, vpId: string | null, kind: AiKind) {
    const rows = await this.prisma.aiKindTokenLimit.findMany({
      where: {
        aiKind: kind,
        dailyLimit: { not: null },
        OR: [
          { setterRole: "owner", scopeId: hotelId },
          { setterRole: "manager", scopeId: branchId },
          ...(vpId ? [{ setterRole: "vp", scopeId: vpId }] : []),
        ],
      },
      select: { dailyLimit: true },
    });
    return minLimit(...rows.map((r) => r.dailyLimit));
  }

  private async resolveScope(actor: AuthPrincipal, query: TokenLimitQuery): Promise<LimitScope> {
    if (!limitRoleOf(actor.role)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只有酒店老板、副总或经理可以设置每日 Token 上限");
    }
    const hotelId = query.hotel_id || actor.hotel_id;
    if (!hotelId || !actor.hotel_owner_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "缺少酒店范围");
    }
    const hotel = await this.prisma.hotel.findFirst({
      where: { id: hotelId, hotelOwnerId: actor.hotel_owner_id },
      select: { id: true },
    });
    if (!hotel || (actor.hotel_id && actor.hotel_id !== hotelId)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "不能设置其他酒店的上限");
    }

    const requestedBranch =
      actor.role === AccountRole.BRANCH_ADMIN ? actor.branch_id : query.branch_id?.trim() || null;
    if (actor.role === AccountRole.BRANCH_ADMIN && !requestedBranch) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "经理未绑定分店");
    }
    if (actor.role === AccountRole.BRANCH_ADMIN && query.branch_id && query.branch_id !== actor.branch_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能设置本分店的上限");
    }

    if (requestedBranch) {
      if (actor.role === AccountRole.HOTEL_VP && !canAccessBranch(actor, requestedBranch)) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能查看管辖分店的上限");
      }
      const branch = await this.prisma.hotelBranch.findFirst({
        where: { id: requestedBranch, hotelId },
        select: { displayName: true, managedByAccountId: true },
      });
      if (!branch) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "分店不存在");
      return {
        hotelId,
        branchId: requestedBranch,
        branchVpId: branch.managedByAccountId,
        view: "branch",
        label: actor.role === AccountRole.BRANCH_ADMIN ? `${branch.displayName} · 本分店` : `${branch.displayName} · 分店`,
      };
    }

    if (actor.role === AccountRole.HOTEL_VP) {
      return { hotelId, branchId: null, branchVpId: null, view: "vp_region", label: "管辖区域" };
    }
    return { hotelId, branchId: null, branchVpId: null, view: "hotel", label: "全酒店" };
  }

  private async todayUsed(aiInstanceId: string, timeZone: string): Promise<number> {
    const agg = await this.prisma.llmTokenUsage.aggregate({
      where: { aiInstanceId, createdAt: { gte: startOfZonedDay(new Date(), timeZone) } },
      _sum: { totalTokens: true },
    });
    return agg._sum.totalTokens ?? 0;
  }
}

export function isAiDailyTokenLimitError(error: unknown): boolean {
  if (!(error instanceof PersistenceError)) return false;
  return error.apiError.error.details?.reason === AI_DAILY_TOKEN_LIMIT_REASON;
}

/** 空 = 无限；全部为空时返回空 */
export function minLimit(...values: Array<number | null | undefined>): number | null {
  const nums = values.filter((n): n is number => typeof n === "number" && Number.isFinite(n));
  if (!nums.length) return null;
  return Math.min(...nums);
}

function findLimit(rows: LimitRow[], role: LimitRole, scopeId: string, kind: AiKind): number | null {
  return rows.find((r) => r.setterRole === role && r.scopeId === scopeId && r.aiKind === kind)?.dailyLimit ?? null;
}

function isAiKind(value: string): value is AiKind {
  return (AI_KINDS as readonly string[]).includes(value);
}

function limitRoleOf(role: string): LimitRole | null {
  if (role === AccountRole.HOTEL_OWNER) return "owner";
  if (role === AccountRole.HOTEL_VP) return "vp";
  if (role === AccountRole.BRANCH_ADMIN) return "manager";
  return null;
}

function parseLimitBody(body: TokenLimitUpdateBody): number | null {
  if (body.unlimited === true) return null;
  if (body.daily_limit == null) {
    throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请选择无限，或填写每日 Token 上限");
  }
  const n = Number(body.daily_limit);
  if (!Number.isInteger(n) || n < 0 || n > MAX_DAILY_LIMIT) {
    throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "每日 Token 上限须为 0 到 10 亿之间的整数，或选择无限");
  }
  return n;
}

