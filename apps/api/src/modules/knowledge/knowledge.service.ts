import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ConfigLifecycle, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AccessPolicyService } from "../access-control/access-policy.service";
import { AuditActions, AuditService } from "../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";
import {
  type EmbeddingProvider,
  keywordScore,
  NullEmbeddingProvider,
  NullRerankProvider,
  type RerankProvider,
} from "./search.providers";

@Injectable()
export class KnowledgeService {
  private embedding: EmbeddingProvider = new NullEmbeddingProvider();
  private rerank: RerankProvider = new NullRerankProvider();

  constructor(
    private readonly prisma: PrismaService,
    private readonly policies: AccessPolicyService,
    private readonly audit: AuditService,
  ) {}

  /** Replaceable providers — leave null implementations when no model configured. */
  setProviders(input: { embedding?: EmbeddingProvider; rerank?: RerankProvider }) {
    if (input.embedding) this.embedding = input.embedding;
    if (input.rerank) this.rerank = input.rerank;
  }

  async createEntry(actor: AuthPrincipal, input: {
    hotel_id: string;
    branch_id?: string | null;
    topic: string;
    body: string;
    source?: string;
    valid_from?: string | null;
    valid_to?: string | null;
  }) {
    this.assertManage(actor);
    const hotel = await this.requireHotel(input.hotel_id);
    const row = await this.prisma.knowledgeEntry.create({
      data: {
        hotelOwnerId: hotel.hotelOwnerId,
        hotelId: hotel.id,
        branchId: input.branch_id ?? null,
        topic: input.topic,
        body: input.body,
        source: input.source ?? null,
        status: ConfigLifecycle.DRAFT,
        validFrom: input.valid_from ? new Date(input.valid_from) : null,
        validTo: input.valid_to ? new Date(input.valid_to) : null,
      },
    });
    return this.toDto(row);
  }

  async publish(actor: AuthPrincipal, id: string) {
    this.assertManage(actor);
    const row = await this.prisma.knowledgeEntry.findUnique({ where: { id } });
    if (!row) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Knowledge entry not found");
    if (row.status !== ConfigLifecycle.DRAFT) {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "Only draft can publish");
    }
    const published = await this.prisma.knowledgeEntry.update({
      where: { id },
      data: { status: ConfigLifecycle.PUBLISHED, publishedAt: new Date() },
    });
    await this.audit.append({
      actor,
      hotelOwnerId: row.hotelOwnerId,
      hotelId: row.hotelId,
      branchId: row.branchId,
      action: AuditActions.CONFIG_PUBLISH,
      targetType: "KnowledgeEntry",
      targetId: id,
    });
    return this.toDto(published);
  }

  async search(input: {
    hotel_id: string;
    query: string;
    limit?: number;
  }) {
    const now = new Date();
    const candidates = await this.prisma.knowledgeEntry.findMany({
      where: {
        hotelId: input.hotel_id,
        status: ConfigLifecycle.PUBLISHED,
        AND: [
          { OR: [{ validFrom: null }, { validFrom: { lte: now } }] },
          { OR: [{ validTo: null }, { validTo: { gte: now } }] },
        ],
      },
      take: 200,
    });

    // Prefer embedding when provider returns vectors; otherwise keyword fallback.
    let scored: Array<{ entry: (typeof candidates)[number]; score: number }>;
    const vectors = await this.embedding.embed([input.query]);
    if (this.embedding.name !== "null" && vectors.length > 0) {
      // Without stored vectors yet, still fall back to keyword — deterministic.
      scored = candidates.map((entry) => ({
        entry,
        score: keywordScore(input.query, `${entry.topic}\n${entry.body}`),
      }));
    } else {
      scored = candidates.map((entry) => ({
        entry,
        score: keywordScore(input.query, `${entry.topic}\n${entry.body}`),
      }));
    }

    scored.sort((a, b) => b.score - a.score);
    const top = scored.filter((s) => s.score > 0).slice(0, input.limit ?? 5);

    if (this.rerank.name !== "null" && top.length) {
      const order = await this.rerank.rerank(
        input.query,
        top.map((t) => t.entry.body),
      );
      order.sort((a, b) => b.score - a.score);
      const reranked = order
        .map((o) => top[o.index])
        .filter((x): x is (typeof top)[number] => !!x);
      return this.toSearchResult(reranked);
    }

    return this.toSearchResult(top);
  }

  private toSearchResult(
    rows: Array<{ entry: {
      id: string;
      topic: string;
      body: string;
      source: string | null;
      updatedAt: Date;
    }; score: number }>,
  ) {
    if (!rows.length) {
      return { miss: true as const, items: [] as const };
    }
    return {
      miss: false as const,
      items: rows.map((row) => ({
        id: row.entry.id,
        topic: row.entry.topic,
        body: row.entry.body,
        source: row.entry.source,
        score: row.score,
        updated_at: row.entry.updatedAt.toISOString(),
      })),
    };
  }

  private assertManage(actor: AuthPrincipal) {
    if (
      this.policies.isPlatformAdmin(actor) ||
      actor.role === AccountRole.HOTEL_OWNER ||
      actor.role === AccountRole.BRANCH_ADMIN
    ) {
      return;
    }
    throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "Cannot manage knowledge");
  }

  private async requireHotel(hotelId: string) {
    const hotel = await this.prisma.hotel.findUnique({ where: { id: hotelId } });
    if (!hotel) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Hotel not found");
    return hotel;
  }

  private toDto(row: {
    id: string;
    hotelOwnerId: string;
    hotelId: string;
    branchId: string | null;
    topic: string;
    body: string;
    source: string | null;
    status: string;
    validFrom: Date | null;
    validTo: Date | null;
    publishedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: row.id,
      hotel_owner_id: row.hotelOwnerId,
      hotel_id: row.hotelId,
      branch_id: row.branchId,
      topic: row.topic,
      body: row.body,
      source: row.source,
      status: row.status,
      valid_from: row.validFrom?.toISOString() ?? null,
      valid_to: row.validTo?.toISOString() ?? null,
      published_at: row.publishedAt?.toISOString() ?? null,
      created_at: row.createdAt.toISOString(),
      updated_at: row.updatedAt.toISOString(),
    };
  }
}
