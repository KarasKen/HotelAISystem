import { Injectable, Logger } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import { Prisma } from "@prisma/client";
import { PersistenceError } from "../../common/persistence/errors";
import { canAccessBranch, managedBranchIds } from "../access-control/branch-scope";
import {
  LLM_USAGE_PURPOSES,
  type LlmTokenUsage,
  type LlmUsageContext,
  type LlmUsagePurpose,
} from "../llm/llm-usage";
import { PrismaService } from "../../prisma/prisma.service";
import {
  DEFAULT_BRANCH_TIMEZONE,
  dateKeyInTimeZone,
  safeBranchTimeZone,
  startOfZonedDay,
  timeZoneOffsetMinutes,
} from "../../common/timezone";

const PURPOSE_LABEL: Record<LlmUsagePurpose, string> = {
  guest_chat: "对客对话",
  staff_judge: "任务判断",
  knowledge_graph: "知识整理",
  translate: "内容翻译",
  system_test: "系统试调用",
};

const KIND_LABEL: Record<string, string> = {
  room: "客房 AI",
  front_desk: "前台 AI",
  broadcast: "播报 AI",
};

const DAY_MS = 24 * 60 * 60 * 1000;
/** 日历按日汇总一次最多查这么多天 */
const MAX_DAILY_SPAN_DAYS = 400;

export type TokenUsageQuery = {
  hotel_id?: string;
  branch_id?: string;
  ai_instance_id?: string;
  purpose?: string;
  kind?: string;
  q?: string;
  period?: string;
  /** ISO 时间，含；与 end_at 同时给时覆盖 period */
  start_at?: string;
  /** ISO 时间，不含 */
  end_at?: string;
  /** 客户端时区相对 UTC 的分钟数（东八区 = 480），按日汇总用 */
  tz_offset?: string | number;
  page?: string | number;
  page_size?: string | number;
};

type Scope = {
  hotelId: string;
  hotelOwnerId: string;
  branchId: string | null;
  branchIds: string[] | null;
  includeVpLayer: boolean;
  includeHotelLayer: boolean;
  vpAccountId: string | null;
  view: "branch" | "vp_region" | "hotel";
  label: string;
};

type Filters = ReturnType<TokenUsageService["parseFilters"]>;
type Range = { from: Date | null; to: Date | null };

@Injectable()
export class TokenUsageService {
  private readonly logger = new Logger(TokenUsageService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(provider: string, usage: LlmTokenUsage, ctx?: LlmUsageContext | null) {
    if (!ctx?.hotelId || !ctx.hotelOwnerId) return;
    if (ctx.purpose === "system_test") return;
    try {
      let branchDisplayName = ctx.branchDisplayName ?? null;
      if (!branchDisplayName && ctx.branchId) {
        const branch = await this.prisma.hotelBranch.findUnique({
          where: { id: ctx.branchId },
          select: { displayName: true },
        });
        branchDisplayName = branch?.displayName ?? null;
      }
      await this.prisma.llmTokenUsage.create({
        data: {
          hotelOwnerId: ctx.hotelOwnerId,
          hotelId: ctx.hotelId,
          branchId: ctx.branchId ?? null,
          vpAccountId: ctx.vpAccountId ?? null,
          aiInstanceId: ctx.aiInstanceId ?? null,
          aiKind: ctx.aiKind ?? null,
          aiDisplayName: ctx.aiDisplayName ?? null,
          branchDisplayName,
          purpose: ctx.purpose,
          provider,
          model: usage.model ?? null,
          promptTokens: usage.promptTokens,
          completionTokens: usage.completionTokens,
          totalTokens: usage.totalTokens,
          estimated: usage.estimated,
        },
      });
    } catch (error) {
      this.logger.warn(`token usage record failed: ${error instanceof Error ? error.message : "unknown"}`);
    }
  }

  /** 概览：总量与各时段消耗、按类型 / 用途归类，以及各 AI / 分店条目数 */
  async summary(actor: AuthPrincipal, query: TokenUsageQuery) {
    const scope = await this.resolveScope(actor, query);
    const filters = this.parseFilters(query);
    const now = new Date();
    const timeZone = await this.resolveScopeTimeZone(scope);
    const range = await this.periodRangeForScope(scope, filters.period, now, timeZone);
    const where = this.buildWhere(scope, filters, range);
    const weekWhere = this.buildWhere(scope, filters, this.periodRange("week", now, timeZone));
    const monthWhere = this.buildWhere(scope, filters, this.periodRange("month", now, timeZone));
    const yearWhere = this.buildWhere(scope, filters, this.periodRange("year", now, timeZone));

    const [totalAgg, weekAgg, monthAgg, yearAgg, byPurpose, byKind, unassignedAgg, aiCount, branchCount] =
      await Promise.all([
        this.prisma.llmTokenUsage.aggregate({
          where,
          _sum: { totalTokens: true, promptTokens: true, completionTokens: true },
          _count: true,
        }),
        this.prisma.llmTokenUsage.aggregate({ where: weekWhere, _sum: { totalTokens: true } }),
        this.prisma.llmTokenUsage.aggregate({ where: monthWhere, _sum: { totalTokens: true } }),
        this.prisma.llmTokenUsage.aggregate({ where: yearWhere, _sum: { totalTokens: true } }),
        this.prisma.llmTokenUsage.groupBy({ by: ["purpose"], where, _sum: { totalTokens: true }, _count: true }),
        this.prisma.llmTokenUsage.groupBy({ by: ["aiKind"], where, _sum: { totalTokens: true }, _count: true }),
        this.prisma.llmTokenUsage.aggregate({
          where: { AND: [where, { aiInstanceId: null }] },
          _sum: { totalTokens: true },
          _count: true,
        }),
        this.prisma.aIInstance.count({ where: this.visibleAiWhere(scope, filters) }),
        scope.view === "branch"
          ? Promise.resolve(0)
          : this.prisma.hotelBranch.count({ where: this.visibleBranchWhere(scope) }),
      ]);

    const total = totalAgg._sum.totalTokens ?? 0;
    const days = await this.spanDays(scope, filters, range.from, now);
    const weeks = Math.max(1, days / 7);
    const months = Math.max(1, days / 30);
    const years = Math.max(1, days / 365);

    return {
      scope: this.scopeDto(scope),
      query: {
        q: filters.q,
        classified: filters.classified,
        period: filters.period,
        ai_instance_id: filters.aiInstanceId,
        purpose: filters.purpose,
        kind: filters.kind,
      },
      totals: {
        total_tokens: total,
        prompt_tokens: totalAgg._sum.promptTokens ?? 0,
        completion_tokens: totalAgg._sum.completionTokens ?? 0,
        call_count: totalAgg._count,
        avg_per_day: round1(total / days),
        week_tokens: weekAgg._sum.totalTokens ?? 0,
        month_tokens: monthAgg._sum.totalTokens ?? 0,
        year_tokens: yearAgg._sum.totalTokens ?? 0,
        avg_per_week: round1(total / weeks),
        avg_per_month: round1(total / months),
        avg_per_year: round1(total / years),
      },
      without_ai: {
        total_tokens: unassignedAgg._sum.totalTokens ?? 0,
        call_count: unassignedAgg._count,
      },
      ai_count: aiCount,
      branch_count: branchCount,
      by_purpose: byPurpose
        .map((row) => ({
          purpose: row.purpose,
          label: PURPOSE_LABEL[row.purpose as LlmUsagePurpose] ?? row.purpose,
          total_tokens: row._sum.totalTokens ?? 0,
          call_count: row._count,
        }))
        .sort((a, b) => b.total_tokens - a.total_tokens),
      by_kind: byKind
        .filter((row) => row.aiKind)
        .map((row) => ({
          kind: row.aiKind as string,
          label: KIND_LABEL[row.aiKind as string] ?? row.aiKind,
          total_tokens: row._sum.totalTokens ?? 0,
          call_count: row._count,
        }))
        .sort((a, b) => b.total_tokens - a.total_tokens),
    };
  }

  /** 各 AI 用量：含零用量的在册 AI，按用量倒序分页 */
  async ais(actor: AuthPrincipal, query: TokenUsageQuery) {
    const scope = await this.resolveScope(actor, query);
    const filters = this.parseFilters(query);
    const range = await this.resolveRange(scope, query, filters);
    const where = this.buildWhere(scope, filters, range);
    const [grouped, ais, branches] = await Promise.all([
      this.prisma.llmTokenUsage.groupBy({
        by: ["aiInstanceId", "aiDisplayName", "aiKind", "branchId"],
        where: { AND: [where, { aiInstanceId: { not: null } }] },
        _sum: { totalTokens: true },
        _count: true,
      }),
      this.prisma.aIInstance.findMany({
        where: this.visibleAiWhere(scope, filters),
        select: { id: true, displayName: true, kind: true, branchId: true },
      }),
      this.prisma.hotelBranch.findMany({
        where: { hotelId: scope.hotelId },
        select: { id: true, displayName: true },
      }),
    ]);
    const branchName = new Map(branches.map((b) => [b.id, b.displayName]));
    const rows = mergeAiRows(ais, grouped).map((row) => ({
      ...row,
      branch_name: row.branch_id ? branchName.get(row.branch_id) ?? null : null,
    }));
    return { scope: this.scopeDto(scope), ...paginate(rows, query, 10) };
  }

  /** 分店用量：含零用量的在册分店，另列老板层 / 副总层（知识整理等不挂分店的调用） */
  async branches(actor: AuthPrincipal, query: TokenUsageQuery) {
    const scope = await this.resolveScope(actor, query);
    const filters = this.parseFilters(query);
    const range = await this.resolveRange(scope, query, filters);
    const where = this.buildWhere(scope, filters, range);
    const [grouped, branches] = await Promise.all([
      this.prisma.llmTokenUsage.groupBy({
        by: ["branchId", "vpAccountId"],
        where,
        _sum: { totalTokens: true },
        _count: true,
      }),
      this.prisma.hotelBranch.findMany({
        where: this.visibleBranchWhere(scope),
        select: { id: true, displayName: true },
      }),
    ]);

    const byBranch = new Map<string, { total: number; count: number }>();
    const layers: Array<{ vpAccountId: string | null; total: number; count: number }> = [];
    for (const row of grouped) {
      const total = row._sum.totalTokens ?? 0;
      if (row.branchId) {
        const hit = byBranch.get(row.branchId) ?? { total: 0, count: 0 };
        hit.total += total;
        hit.count += row._count;
        byBranch.set(row.branchId, hit);
      } else {
        layers.push({ vpAccountId: row.vpAccountId, total, count: row._count });
      }
    }

    const vpIds = layers.map((l) => l.vpAccountId).filter((id): id is string => Boolean(id));
    const vpNames = vpIds.length
      ? new Map(
          (
            await this.prisma.account.findMany({
              where: { id: { in: vpIds } },
              select: { id: true, displayName: true },
            })
          ).map((a) => [a.id, a.displayName]),
        )
      : new Map<string, string>();

    const nameQuery = filters.nameQuery.toLowerCase();
    const rows = [
      ...branches
        .map((branch) => {
          const hit = byBranch.get(branch.id);
          return {
            id: branch.id,
            branch_id: branch.id as string | null,
            name: branch.displayName,
            is_layer: false,
            total_tokens: hit?.total ?? 0,
            call_count: hit?.count ?? 0,
          };
        })
        .filter((row) => !nameQuery || row.call_count > 0 || row.name.toLowerCase().includes(nameQuery)),
      ...layers.map((layer) => ({
        id: layer.vpAccountId ? `layer:vp:${layer.vpAccountId}` : "layer:hotel",
        branch_id: null as string | null,
        name: layer.vpAccountId
          ? `副总层 · ${vpNames.get(layer.vpAccountId) ?? "副总"}`
          : "酒店本部（老板层）",
        is_layer: true,
        total_tokens: layer.total,
        call_count: layer.count,
      })),
    ].sort((a, b) => b.total_tokens - a.total_tokens || a.name.localeCompare(b.name, "zh"));

    return { scope: this.scopeDto(scope), ...paginate(rows, query, 10) };
  }

  /** 历史明细：可按起止时间查询，附区间合计（类似银行账单） */
  async records(actor: AuthPrincipal, query: TokenUsageQuery) {
    const scope = await this.resolveScope(actor, query);
    const filters = this.parseFilters(query);
    const range = await this.resolveRange(scope, query, filters);
    const where = this.buildWhere(scope, filters, range);
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(50, Math.max(1, Number(query.page_size) || 20));
    const [agg, estimatedCount, rows] = await Promise.all([
      this.prisma.llmTokenUsage.aggregate({
        where,
        _sum: { totalTokens: true, promptTokens: true, completionTokens: true },
        _count: true,
      }),
      this.prisma.llmTokenUsage.count({ where: { AND: [where, { estimated: true }] } }),
      this.prisma.llmTokenUsage.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      scope: this.scopeDto(scope),
      range: {
        start_at: range.from?.toISOString() ?? null,
        end_at: range.to?.toISOString() ?? null,
      },
      summary: {
        total_tokens: agg._sum.totalTokens ?? 0,
        prompt_tokens: agg._sum.promptTokens ?? 0,
        completion_tokens: agg._sum.completionTokens ?? 0,
        call_count: agg._count,
        estimated_count: estimatedCount,
      },
      page,
      page_size: pageSize,
      total: agg._count,
      items: rows.map((row) => ({
        id: row.id,
        created_at: row.createdAt.toISOString(),
        branch_id: row.branchId,
        branch_name: row.branchDisplayName,
        ai_instance_id: row.aiInstanceId,
        ai_name: row.aiDisplayName,
        ai_kind: row.aiKind,
        ai_kind_label: row.aiKind ? KIND_LABEL[row.aiKind] ?? row.aiKind : null,
        purpose: row.purpose,
        purpose_label: PURPOSE_LABEL[row.purpose as LlmUsagePurpose] ?? row.purpose,
        provider: row.provider,
        model: row.model,
        prompt_tokens: row.promptTokens,
        completion_tokens: row.completionTokens,
        total_tokens: row.totalTokens,
        estimated: row.estimated,
      })),
    };
  }

  /** 按客户端本地日期汇总，供日历标记与账单日小计 */
  async daily(actor: AuthPrincipal, query: TokenUsageQuery) {
    const scope = await this.resolveScope(actor, query);
    const filters = this.parseFilters(query);
    const now = new Date();
    const timeZone = await this.resolveScopeTimeZone(scope);
    const explicit = await this.resolveRange(scope, query, filters);
    const from = explicit.from ?? new Date(now.getTime() - 30 * DAY_MS);
    const to = explicit.to ?? now;
    if (to.getTime() - from.getTime() > MAX_DAILY_SPAN_DAYS * DAY_MS) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "查询区间过长，请缩短到一年以内");
    }
    const mixed = await this.scopeHasMixedTimeZones(scope);
    const rows = mixed
      ? await this.prisma.$queryRaw<Array<{ day: string; tokens: bigint | number; calls: bigint | number }>>(
          Prisma.sql`
            SELECT to_char(
                     ((u.created_at AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(NULLIF(b.timezone, ''), ${DEFAULT_BRANCH_TIMEZONE})),
                     'YYYY-MM-DD'
                   ) AS day,
                   COALESCE(SUM(u.total_tokens), 0)::bigint AS tokens,
                   COUNT(*)::bigint AS calls
            FROM (
              SELECT created_at, total_tokens, branch_id
              FROM llm_token_usages
              WHERE ${this.whereSql(scope, filters, { from, to })}
            ) u
            LEFT JOIN hotel_branches b ON b.id = u.branch_id
            GROUP BY 1
            ORDER BY 1`,
        )
      : await this.prisma.$queryRaw<Array<{ day: string; tokens: bigint | number; calls: bigint | number }>>(
          Prisma.sql`
            SELECT to_char(((created_at AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone}), 'YYYY-MM-DD') AS day,
                   COALESCE(SUM(total_tokens), 0)::bigint AS tokens,
                   COUNT(*)::bigint AS calls
            FROM llm_token_usages
            WHERE ${this.whereSql(scope, filters, { from, to })}
            GROUP BY 1
            ORDER BY 1`,
        );
    return {
      scope: this.scopeDto(scope),
      timezone: timeZone,
      today: dateKeyInTimeZone(now, timeZone),
      tz_offset: timeZoneOffsetMinutes(now, timeZone),
      days: rows.map((row) => ({
        date: row.day,
        total_tokens: Number(row.tokens),
        call_count: Number(row.calls),
      })),
    };
  }

  private scopeDto(scope: Scope) {
    return { view: scope.view, label: scope.label, hotel_id: scope.hotelId, branch_id: scope.branchId };
  }

  private async resolveScope(actor: AuthPrincipal, query: TokenUsageQuery): Promise<Scope> {
    if (
      actor.role !== AccountRole.HOTEL_OWNER &&
      actor.role !== AccountRole.HOTEL_VP &&
      actor.role !== AccountRole.BRANCH_ADMIN
    ) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只有酒店老板、副总或经理可以查看 Token 用量");
    }
    const hotelId = query.hotel_id || actor.hotel_id;
    if (!hotelId || !actor.hotel_owner_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "缺少酒店范围");
    }
    if (actor.hotel_id && actor.hotel_id !== hotelId) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "不能查看其他酒店的用量");
    }

    const requestedBranch = query.branch_id?.trim() || null;
    if (actor.role === AccountRole.BRANCH_ADMIN) {
      if (!actor.branch_id) throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "经理未绑定分店");
      if (requestedBranch && requestedBranch !== actor.branch_id) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能查看本分店用量");
      }
      const branch = await this.prisma.hotelBranch.findUnique({
        where: { id: actor.branch_id },
        select: { displayName: true },
      });
      return {
        hotelId,
        hotelOwnerId: actor.hotel_owner_id,
        branchId: actor.branch_id,
        branchIds: [actor.branch_id],
        includeVpLayer: false,
        includeHotelLayer: false,
        vpAccountId: null,
        view: "branch",
        label: branch?.displayName ? `${branch.displayName} · 本分店` : "本分店",
      };
    }

    if (requestedBranch) {
      if (!canAccessBranch(actor, requestedBranch)) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "不能查看该分店用量");
      }
      const branch = await this.prisma.hotelBranch.findFirst({
        where: { id: requestedBranch, hotelId },
        select: { displayName: true },
      });
      if (!branch) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "分店不存在");
      return {
        hotelId,
        hotelOwnerId: actor.hotel_owner_id,
        branchId: requestedBranch,
        branchIds: [requestedBranch],
        includeVpLayer: false,
        includeHotelLayer: false,
        vpAccountId: null,
        view: "branch",
        label: `${branch.displayName} · 分店`,
      };
    }

    if (actor.role === AccountRole.HOTEL_VP) {
      const ids = managedBranchIds(actor);
      return {
        hotelId,
        hotelOwnerId: actor.hotel_owner_id,
        branchId: null,
        branchIds: ids.length > 0 ? ids : ["__none__"],
        includeVpLayer: true,
        includeHotelLayer: false,
        vpAccountId: actor.account_id,
        view: "vp_region",
        label: "管辖区域",
      };
    }

    return {
      hotelId,
      hotelOwnerId: actor.hotel_owner_id,
      branchId: null,
      branchIds: null,
      includeVpLayer: true,
      includeHotelLayer: true,
      vpAccountId: null,
      view: "hotel",
      label: "全酒店",
    };
  }

  private parseFilters(query: TokenUsageQuery) {
    const q = (query.q ?? "").trim();
    const classified = classifyQuery(q);
    const purpose = asPurpose(query.purpose) ?? classified.purpose;
    const kind = asKind(query.kind) ?? classified.kind;
    const period = asPeriod(query.period);
    return {
      q,
      classified: classified.hint,
      nameQuery: classified.nameQuery,
      purpose,
      kind,
      period,
      aiInstanceId: query.ai_instance_id?.trim() || null,
    };
  }

  /** start_at / end_at 齐全时按起止时间，否则按 period */
  private async resolveRange(scope: Scope, query: TokenUsageQuery, filters: Filters): Promise<Range> {
    const from = asDate(query.start_at);
    const to = asDate(query.end_at);
    if (from && to) {
      if (to.getTime() <= from.getTime()) {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "结束日期不能早于开始日期");
      }
      return { from, to };
    }
    const timeZone = await this.resolveScopeTimeZone(scope);
    return this.periodRangeForScope(scope, filters.period, new Date(), timeZone);
  }

  private buildWhere(scope: Scope, filters: Filters, range: Range): Prisma.LlmTokenUsageWhereInput {
    const and: Prisma.LlmTokenUsageWhereInput[] = [{ hotelId: scope.hotelId }];
    if (range.from) and.push({ createdAt: { gte: range.from } });
    if (range.to) and.push({ createdAt: { lt: range.to } });
    if (scope.branchIds) {
      const branchClause: Prisma.LlmTokenUsageWhereInput[] = [{ branchId: { in: scope.branchIds } }];
      if (scope.includeVpLayer) {
        branchClause.push(
          scope.vpAccountId ? { branchId: null, vpAccountId: scope.vpAccountId } : { branchId: null },
        );
      }
      and.push({ OR: branchClause });
    } else if (!scope.includeHotelLayer) {
      and.push({ branchId: { not: null } });
    }
    if (filters.aiInstanceId) and.push({ aiInstanceId: filters.aiInstanceId });
    if (filters.purpose) and.push({ purpose: filters.purpose });
    if (filters.kind) and.push({ aiKind: filters.kind });
    if (filters.nameQuery) {
      and.push({
        OR: [
          { aiDisplayName: { contains: filters.nameQuery, mode: "insensitive" } },
          { branchDisplayName: { contains: filters.nameQuery, mode: "insensitive" } },
        ],
      });
    }
    return { AND: and };
  }

  /** 与 buildWhere 同口径的 SQL 片段（按日汇总要用原生 SQL） */
  private whereSql(scope: Scope, filters: Filters, range: Range): Prisma.Sql {
    const parts: Prisma.Sql[] = [Prisma.sql`hotel_id = ${scope.hotelId}`];
    // created_at 是不带时区的 UTC 时间，按字符串转 timestamp 比较，避开会话时区
    if (range.from) parts.push(Prisma.sql`created_at >= ${utcStamp(range.from)}::timestamp`);
    if (range.to) parts.push(Prisma.sql`created_at < ${utcStamp(range.to)}::timestamp`);
    if (scope.branchIds) {
      const ids = Prisma.join(scope.branchIds);
      if (!scope.includeVpLayer) {
        parts.push(Prisma.sql`branch_id IN (${ids})`);
      } else if (scope.vpAccountId) {
        parts.push(
          Prisma.sql`(branch_id IN (${ids}) OR (branch_id IS NULL AND vp_account_id = ${scope.vpAccountId}))`,
        );
      } else {
        parts.push(Prisma.sql`(branch_id IN (${ids}) OR branch_id IS NULL)`);
      }
    } else if (!scope.includeHotelLayer) {
      parts.push(Prisma.sql`branch_id IS NOT NULL`);
    }
    if (filters.aiInstanceId) parts.push(Prisma.sql`ai_instance_id = ${filters.aiInstanceId}`);
    if (filters.purpose) parts.push(Prisma.sql`purpose = ${filters.purpose}`);
    if (filters.kind) parts.push(Prisma.sql`ai_kind = ${filters.kind}`);
    if (filters.nameQuery) {
      const like = `%${filters.nameQuery.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
      parts.push(Prisma.sql`(ai_display_name ILIKE ${like} OR branch_display_name ILIKE ${like})`);
    }
    return Prisma.join(parts, " AND ");
  }

  private async periodRangeForScope(scope: Scope, period: string, now: Date, timeZone: string): Promise<Range> {
    if (period === "day") {
      const zones = await this.scopeTimeZones(scope);
      const starts = zones.map((tz) => startOfZonedDay(now, tz).getTime());
      return { from: new Date(Math.min(...starts)), to: null };
    }
    return this.periodRange(period, now, timeZone);
  }

  private periodRange(period: string, now: Date, timeZone: string): Range {
    if (period === "day") return { from: startOfZonedDay(now, timeZone), to: null };
    if (period === "week") return { from: new Date(now.getTime() - 7 * DAY_MS), to: null };
    if (period === "month") return { from: new Date(now.getTime() - 30 * DAY_MS), to: null };
    if (period === "year") return { from: new Date(now.getTime() - 365 * DAY_MS), to: null };
    return { from: null, to: null };
  }

  private async resolveScopeTimeZone(scope: Scope): Promise<string> {
    const zones = await this.scopeTimeZones(scope);
    const unique = [...new Set(zones)];
    return unique.length === 1 ? unique[0]! : DEFAULT_BRANCH_TIMEZONE;
  }

  private async scopeHasMixedTimeZones(scope: Scope): Promise<boolean> {
    const unique = [...new Set(await this.scopeTimeZones(scope))];
    return unique.length > 1;
  }

  private async scopeTimeZones(scope: Scope): Promise<string[]> {
    if (scope.branchId) {
      const branch = await this.prisma.hotelBranch.findUnique({
        where: { id: scope.branchId },
        select: { timezone: true },
      });
      return [safeBranchTimeZone(branch?.timezone)];
    }
    const rows = await this.prisma.hotelBranch.findMany({
      where: this.visibleBranchWhere(scope),
      select: { timezone: true },
    });
    if (!rows.length) return [DEFAULT_BRANCH_TIMEZONE];
    return rows.map((row) => safeBranchTimeZone(row.timezone));
  }

  private async spanDays(scope: Scope, filters: Filters, from: Date | null, now: Date): Promise<number> {
    if (from) return Math.max(1, Math.ceil((now.getTime() - from.getTime()) / DAY_MS));
    const first = await this.prisma.llmTokenUsage.findFirst({
      where: this.buildWhere(scope, filters, { from: null, to: null }),
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    });
    if (!first) return 1;
    return Math.max(1, Math.ceil((now.getTime() - first.createdAt.getTime()) / DAY_MS));
  }

  private visibleAiWhere(scope: Scope, filters: Filters): Prisma.AIInstanceWhereInput {
    return {
      hotelId: scope.hotelId,
      status: "active",
      ...(scope.branchIds ? { branchId: { in: scope.branchIds } } : {}),
      ...(filters.kind ? { kind: filters.kind } : {}),
      ...(filters.aiInstanceId ? { id: filters.aiInstanceId } : {}),
      ...(filters.nameQuery ? { displayName: { contains: filters.nameQuery, mode: "insensitive" as const } } : {}),
    };
  }

  private visibleBranchWhere(scope: Scope): Prisma.HotelBranchWhereInput {
    return {
      hotelId: scope.hotelId,
      status: "active",
      ...(scope.branchIds ? { id: { in: scope.branchIds } } : {}),
    };
  }
}

function classifyQuery(q: string): {
  purpose: LlmUsagePurpose | null;
  kind: string | null;
  nameQuery: string;
  hint: string | null;
} {
  if (!q) return { purpose: null, kind: null, nameQuery: "", hint: null };
  let rest = q;
  let purpose: LlmUsagePurpose | null = null;
  let kind: string | null = null;
  const hints: string[] = [];
  if (/知识|图谱|整理/.test(rest)) {
    purpose = "knowledge_graph";
    rest = rest.replace(/知识|图谱|整理/g, " ");
    hints.push("知识整理");
  } else if (/任务判断|判断任务|接手/.test(rest)) {
    purpose = "staff_judge";
    rest = rest.replace(/任务判断|判断任务|接手/g, " ");
    hints.push("任务判断");
  } else if (/对客|对话|聊天/.test(rest)) {
    purpose = "guest_chat";
    rest = rest.replace(/对客|对话|聊天/g, " ");
    hints.push("对客对话");
  }
  if (/客房/.test(rest)) {
    kind = "room";
    rest = rest.replace(/客房\s*AI|客房/g, " ");
    hints.push("客房 AI");
  } else if (/前台/.test(rest)) {
    kind = "front_desk";
    rest = rest.replace(/前台\s*AI|前台/g, " ");
    hints.push("前台 AI");
  } else if (/播报/.test(rest)) {
    kind = "broadcast";
    rest = rest.replace(/播报\s*AI|播报/g, " ");
    hints.push("播报 AI");
  }
  const nameQuery = rest.replace(/\s+/g, " ").trim();
  if (nameQuery) hints.push(`名称含「${nameQuery}」`);
  return { purpose, kind, nameQuery, hint: hints.length ? hints.join(" · ") : null };
}

function asPurpose(value?: string): LlmUsagePurpose | null {
  if (!value) return null;
  return (LLM_USAGE_PURPOSES as readonly string[]).includes(value) ? (value as LlmUsagePurpose) : null;
}

function asKind(value?: string): string | null {
  if (value === "room" || value === "front_desk" || value === "broadcast") return value;
  return null;
}

function asPeriod(value?: string): "all" | "day" | "week" | "month" | "year" {
  if (value === "day" || value === "week" || value === "month" || value === "year") return value;
  return "all";
}

function asDate(value?: string): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function utcStamp(date: Date): string {
  return date.toISOString().replace("Z", "");
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function paginate<T>(rows: T[], query: TokenUsageQuery, defaultSize: number) {
  const pageSize = Math.min(50, Math.max(1, Number(query.page_size) || defaultSize));
  const lastPage = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(lastPage, Math.max(1, Number(query.page) || 1));
  return {
    page,
    page_size: pageSize,
    total: rows.length,
    items: rows.slice((page - 1) * pageSize, page * pageSize),
  };
}

function mergeAiRows(
  ais: Array<{ id: string; displayName: string; kind: string; branchId: string }>,
  grouped: Array<{
    aiInstanceId: string | null;
    aiDisplayName: string | null;
    aiKind: string | null;
    branchId: string | null;
    _sum: { totalTokens: number | null };
    _count: number;
  }>,
) {
  const used = new Map<string, { total: number; count: number; name: string; kind: string | null; branchId: string | null }>();
  for (const row of grouped) {
    if (!row.aiInstanceId) continue;
    const hit = used.get(row.aiInstanceId);
    if (hit) {
      hit.total += row._sum.totalTokens ?? 0;
      hit.count += row._count;
      continue;
    }
    used.set(row.aiInstanceId, {
      total: row._sum.totalTokens ?? 0,
      count: row._count,
      name: row.aiDisplayName || "AI",
      kind: row.aiKind,
      branchId: row.branchId,
    });
  }
  const rows = ais.map((ai) => {
    const hit = used.get(ai.id);
    used.delete(ai.id);
    return {
      ai_instance_id: ai.id,
      ai_name: ai.displayName,
      ai_kind: ai.kind,
      ai_kind_label: KIND_LABEL[ai.kind] ?? ai.kind,
      branch_id: ai.branchId as string | null,
      total_tokens: hit?.total ?? 0,
      call_count: hit?.count ?? 0,
    };
  });
  for (const [id, hit] of used) {
    rows.push({
      ai_instance_id: id,
      ai_name: hit.name,
      ai_kind: hit.kind ?? "room",
      ai_kind_label: hit.kind ? KIND_LABEL[hit.kind] ?? hit.kind : "AI",
      branch_id: hit.branchId,
      total_tokens: hit.total,
      call_count: hit.count,
    });
  }
  return rows.sort((a, b) => b.total_tokens - a.total_tokens || a.ai_name.localeCompare(b.ai_name, "zh"));
}
