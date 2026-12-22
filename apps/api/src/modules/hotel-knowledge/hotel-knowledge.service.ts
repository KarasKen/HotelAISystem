import { Injectable, Logger } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AuditActions, AuditService } from "../audit/audit.service";
import { LlmService } from "../llm/llm.service";
import type { LlmUsageContext } from "../llm/llm-usage";
import { PrismaService } from "../../prisma/prisma.service";
import { gatherMaterial } from "./extract";

type LayerKey = { branchId: string | null; vpAccountId: string | null };
type LayerName = "hotel" | "vp" | "branch";
type ViewName = "hotel_global" | "vp_global" | "branch";

type FactDraft = { subject: string; predicate: string; object: string; note: string };

const GRAPH_SYSTEM = `你把酒店资料整理成知识图谱三元组。只输出 JSON：{"facts":[{"subject":"","predicate":"","object":"","note":""}]}。
要求：
- 只写资料里明确出现的内容，不要编造。
- subject / predicate / object 用简体中文短句。一条事实一个三元组。
- 酒店特色、设施、房价政策、营业时间、常见问答都要拆开。
- 同一主题前后说法矛盾时，以较后、较具体的说法为准，只保留一条。
- 最多 40 条。`;

@Injectable()
export class HotelKnowledgeService {
  private readonly logger = new Logger(HotelKnowledgeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly llm: LlmService,
  ) {}

  private assertCanManage(actor: AuthPrincipal) {
    if (
      actor.role !== AccountRole.HOTEL_OWNER &&
      actor.role !== AccountRole.HOTEL_VP &&
      actor.role !== AccountRole.BRANCH_ADMIN
    ) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只有酒店老板、副总或经理可以维护本店信息知识库");
    }
    if (!actor.hotel_id || !actor.hotel_owner_id) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请先选择酒店");
    }
  }

  /** 写入永远落在操作者自己这一层，不写进下级账号的库 */
  private ownLayer(actor: AuthPrincipal): { layer: LayerKey; name: LayerName } {
    if (actor.role === AccountRole.BRANCH_ADMIN) {
      if (!actor.branch_id) {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "当前账号没有所属分店");
      }
      return { layer: { branchId: actor.branch_id, vpAccountId: null }, name: "branch" };
    }
    if (actor.role === AccountRole.HOTEL_VP) {
      return { layer: { branchId: null, vpAccountId: actor.account_id }, name: "vp" };
    }
    return { layer: { branchId: null, vpAccountId: null }, name: "hotel" };
  }

  private async viewContext(actor: AuthPrincipal, requestedBranchId?: string | null): Promise<{
    view: ViewName;
    focusBranchId: string | null;
    label: string;
  }> {
    if (actor.role === AccountRole.BRANCH_ADMIN) {
      const branch = await this.prisma.hotelBranch.findUnique({
        where: { id: actor.branch_id ?? "" },
        select: { displayName: true },
      });
      return { view: "branch", focusBranchId: actor.branch_id, label: branch?.displayName ?? "本店" };
    }
    const branchId = requestedBranchId?.trim() || null;
    if (actor.role === AccountRole.HOTEL_VP) {
      if (!branchId) return { view: "vp_global", focusBranchId: null, label: "副总知识库" };
      if (!(actor.managed_branch_ids ?? []).includes(branchId)) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能查看管辖分店的知识库");
      }
      const branch = await this.prisma.hotelBranch.findUnique({
        where: { id: branchId },
        select: { displayName: true },
      });
      return { view: "branch", focusBranchId: branchId, label: branch?.displayName ?? "分店" };
    }
    if (!branchId) return { view: "hotel_global", focusBranchId: null, label: "老板知识库" };
    const branch = await this.prisma.hotelBranch.findUnique({
      where: { id: branchId },
      select: { displayName: true, hotelId: true },
    });
    if (!branch || branch.hotelId !== actor.hotel_id) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "分店不存在");
    }
    return { view: "branch", focusBranchId: branchId, label: branch.displayName };
  }

  private layerWhere(hotelId: string, layer: LayerKey) {
    return {
      hotelId,
      branchId: layer.branchId,
      vpAccountId: layer.vpAccountId,
    };
  }

  private scopeOf(row: { branchId: string | null; vpAccountId: string | null }): LayerName {
    if (row.branchId) return "branch";
    if (row.vpAccountId) return "vp";
    return "hotel";
  }

  /** 页面上的生成记录只属于当前区域这一层，不把上级记录混进来 */
  private recordLayer(
    actor: AuthPrincipal,
    view: { view: ViewName; focusBranchId: string | null },
  ): LayerKey {
    if (view.view === "branch" && view.focusBranchId) {
      return { branchId: view.focusBranchId, vpAccountId: null };
    }
    if (view.view === "vp_global") {
      return { branchId: null, vpAccountId: actor.account_id };
    }
    return { branchId: null, vpAccountId: null };
  }

  async list(actor: AuthPrincipal, requestedBranchId?: string | null) {
    this.assertCanManage(actor);
    const hotelId = actor.hotel_id as string;
    const own = this.ownLayer(actor);
    const view = await this.viewContext(actor, requestedBranchId);
    const layer = this.recordLayer(actor, view);
    const ownHere = layer.branchId === own.layer.branchId && layer.vpAccountId === own.layer.vpAccountId;
    const factRows = await this.prisma.hotelKnowledgeFact.findMany({
      where: { ...this.layerWhere(hotelId, layer), active: true },
      orderBy: { createdAt: "asc" },
      take: 200,
    });
    const facts = factRows.map((row) => {
      const scope = this.scopeOf(row);
      return {
        id: row.id,
        subject: row.subject,
        predicate: row.predicate,
        object: row.objectText,
        note: row.note,
        scope,
        inherited: false,
        can_delete: true,
      };
    });
    const sources = await this.prisma.hotelKnowledgeSource.findMany({
      where: this.layerWhere(hotelId, layer),
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    const counts = sources.length
      ? await this.prisma.hotelKnowledgeFact.groupBy({
          by: ["sourceId"],
          where: { sourceId: { in: sources.map((row) => row.id) }, active: true },
          _count: { _all: true },
        })
      : [];
    const countOf = new Map(counts.map((row) => [row.sourceId, row._count._all]));
    return {
      view: view.view,
      scope_label: view.label,
      own_layer: own.name,
      hint: this.hint(own.name, view, ownHere),
      can_compose: true,
      facts,
      sources: sources.map((row) => {
        const scope = this.scopeOf(row);
        const uploaded = row.sourceKind === "file" || row.sourceKind === "image" || row.sourceKind === "pdf";
        return {
          id: row.id,
          title: row.title,
          source_kind: row.sourceKind,
          file_name: uploaded ? row.originalName || row.title : "",
          status: row.status,
          error: row.error,
          fact_count: countOf.get(row.id) ?? 0,
          created_at: row.createdAt.toISOString(),
          scope,
          inherited: false,
          can_delete: true,
          can_view: true,
        };
      }),
    };
  }

  private hint(own: LayerName, view: { view: ViewName; label: string }, ownHere: boolean): string {
    if (!ownHere) {
      return `当前是「${view.label}」的生成记录，可以在这里上传和删除，内容记在这家分店。要整理自己的记录，先切回全部区域。`;
    }
    if (own === "hotel") {
      return "下面只显示你自己的生成记录。要看某家分店的记录，先进入该分店区域。AI 回答时仍会一并检索副总和分店的知识库。";
    }
    if (own === "vp") {
      return "下面只显示你自己的生成记录，不列出老板的上传记录。要看某家分店的记录，先进入该分店区域。";
    }
    return "下面只显示本店自己的生成记录。AI 回答时仍会用到上级知识库，这里不列出上级的上传记录。";
  }

  /** 管理端可见层：老板库 + 当前视角下的副总库 / 分店库 */
  private async visibleLayers(
    hotelId: string,
    own: { layer: LayerKey; name: LayerName },
    view: { view: ViewName; focusBranchId: string | null },
  ): Promise<Array<{ key: LayerKey }>> {
    const layers: Array<{ key: LayerKey }> = [{ key: { branchId: null, vpAccountId: null } }];
    if (view.view === "hotel_global") return layers;
    if (view.view === "vp_global") {
      if (own.name === "vp") layers.push({ key: own.layer });
      return layers;
    }
    if (!view.focusBranchId) return layers;
    const branch = await this.prisma.hotelBranch.findUnique({
      where: { id: view.focusBranchId },
      select: { managedByAccountId: true, hotelId: true },
    });
    if (!branch || branch.hotelId !== hotelId) return layers;
    if (branch.managedByAccountId) {
      layers.push({ key: { branchId: null, vpAccountId: branch.managedByAccountId } });
    }
    layers.push({ key: { branchId: view.focusBranchId, vpAccountId: null } });
    return layers;
  }

  /** 对客：老板层 + 该店副总层 + 分店层 */
  private async branchChain(hotelId: string, branchId: string): Promise<Array<{ key: LayerKey }>> {
    return this.visibleLayers(
      hotelId,
      { layer: { branchId: null, vpAccountId: null }, name: "hotel" },
      { view: "branch", focusBranchId: branchId },
    );
  }

  async ingest(
    actor: AuthPrincipal,
    input: { mode?: string; branch_id?: string; text?: string; file_name?: string; file_data_url?: string; url?: string },
  ) {
    this.assertCanManage(actor);
    const hotelId = actor.hotel_id as string;
    const view = await this.viewContext(actor, input.branch_id);
    const layer = this.recordLayer(actor, view);
    let material;
    try {
      material = await gatherMaterial(input);
    } catch (error) {
      throw new PersistenceError(
        ErrorReasonCode.VALIDATION_FAILED,
        error instanceof Error ? error.message : "资料读取失败",
      );
    }

    let drafts: FactDraft[] = [];
    let status = "ready";
    let errorText = "";
    try {
      drafts = await this.toFacts(material.text, material.images, {
        hotelOwnerId: actor.hotel_owner_id,
        hotelId,
        branchId: layer.branchId,
        vpAccountId: layer.vpAccountId,
        purpose: "knowledge_graph",
      });
      if (!drafts.length) throw new Error("没有整理出可用知识点");
    } catch (error) {
      status = "failed";
      errorText = error instanceof Error ? error.message : "整理失败";
      this.logger.warn(`knowledge graph failed: ${errorText}`);
    }

    const source = await this.prisma.hotelKnowledgeSource.create({
      data: {
        hotelOwnerId: actor.hotel_owner_id as string,
        hotelId,
        branchId: layer.branchId,
        vpAccountId: layer.vpAccountId,
        sourceKind: material.kind,
        title: material.title.slice(0, 120),
        mode: "supplement",
        status,
        error: errorText.slice(0, 300),
        rawExcerpt: material.text.slice(0, 4000),
        originalName: material.originalName.slice(0, 180),
        mime: material.mime.slice(0, 120),
        originalData: material.original ? new Uint8Array(material.original) : null,
        createdByAccountId: actor.account_id,
      },
    });

    let replaced = 0;
    let added = 0;
    if (status === "ready") {
      const applied = await this.applyFacts(actor, layer, source.id, drafts);
      replaced = applied.replaced;
      added = applied.added;
    }

    await this.audit.append({
      actor,
      branchId: layer.branchId,
      action: AuditActions.CONFIG_PUBLISH,
      targetType: "hotel_knowledge",
      targetId: source.id,
      afterSummary: { status, added, replaced, kind: material.kind },
    });

    if (status !== "ready") {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, errorText || "知识图谱整理失败");
    }
    return { id: source.id, added, replaced };
  }

  private async toFacts(text: string, images: string[], usage?: LlmUsageContext): Promise<FactDraft[]> {
    const user = text.trim()
      ? `请整理下面的酒店资料：\n${text.slice(0, 12_000)}`
      : "请阅读图片里的酒店介绍、特色和问答，整理成知识图谱。";
    const raw = await this.llm.completeJson({
      system: GRAPH_SYSTEM,
      user,
      images: images.slice(0, 2),
      timeoutMs: 40_000,
      maxTokens: 1800,
      usage,
    });
    return parseFacts(raw);
  }

  private async applyFacts(
    actor: AuthPrincipal,
    layer: LayerKey,
    sourceId: string,
    drafts: FactDraft[],
  ) {
    const hotelId = actor.hotel_id as string;
    const where = this.layerWhere(hotelId, layer);
    const existing = await this.prisma.hotelKnowledgeFact.findMany({
      where: { ...where, active: true },
      select: { id: true, fingerprint: true, objectText: true },
    });
    let replaced = 0;
    let added = 0;
    for (const draft of drafts) {
      const fingerprint = factKey(draft.subject, draft.predicate);
      const objectNorm = norm(draft.object);
      const same = existing.find((row) => row.fingerprint === fingerprint && norm(row.objectText) === objectNorm);
      if (same) continue;
      const clashes = existing.filter((row) => row.fingerprint === fingerprint);
      if (clashes.length) {
        const clashIds = clashes.map((row) => row.id);
        await this.prisma.hotelKnowledgeVector.deleteMany({ where: { factId: { in: clashIds } } });
        await this.prisma.hotelKnowledgeFact.updateMany({
          where: { id: { in: clashIds } },
          data: { active: false },
        });
        replaced += clashes.length;
        for (const row of clashes) {
          const index = existing.findIndex((item) => item.id === row.id);
          if (index >= 0) existing.splice(index, 1);
        }
      }
      const created = await this.prisma.hotelKnowledgeFact.create({
        data: {
          hotelOwnerId: actor.hotel_owner_id as string,
          hotelId,
          branchId: layer.branchId,
          vpAccountId: layer.vpAccountId,
          sourceId,
          subject: draft.subject,
          predicate: draft.predicate,
          objectText: draft.object,
          note: draft.note,
          fingerprint,
          active: true,
        },
      });
      const chunk = `${draft.subject}｜${draft.predicate}｜${draft.object}`;
      await this.prisma.hotelKnowledgeVector.create({
        data: {
          hotelId,
          sourceId,
          factId: created.id,
          chunk,
          embedding: hashEmbed(chunk),
        },
      });
      existing.push({ id: created.id, fingerprint, objectText: draft.object });
      added += 1;
    }
    return { added, replaced };
  }

  async readSource(actor: AuthPrincipal, id: string) {
    this.assertCanManage(actor);
    const row = await this.requireVisibleSource(actor, id);
    const facts = await this.prisma.hotelKnowledgeFact.findMany({
      where: { sourceId: id, active: true },
      orderBy: { createdAt: "asc" },
    });
    const uploaded = row.sourceKind === "file" || row.sourceKind === "image" || row.sourceKind === "pdf";
    const data = row.originalData ? Buffer.from(row.originalData).toString("base64") : null;
    return {
      id: row.id,
      title: row.title,
      file_name: uploaded ? row.originalName || row.title : "",
      mime: row.mime || "text/plain",
      source_kind: row.sourceKind,
      text: row.rawExcerpt,
      created_at: row.createdAt.toISOString(),
      status: row.status,
      error: row.error,
      scope: this.scopeOf(row),
      can_delete: true,
      data_base64: data,
      facts: facts.map((fact) => ({
        id: fact.id,
        subject: fact.subject,
        predicate: fact.predicate,
        object: fact.objectText,
        note: fact.note,
      })),
    };
  }

  async removeSource(actor: AuthPrincipal, id: string) {
    this.assertCanManage(actor);
    await this.requireVisibleSource(actor, id);
    await this.prisma.hotelKnowledgeVector.deleteMany({ where: { sourceId: id } });
    await this.prisma.hotelKnowledgeFact.deleteMany({ where: { sourceId: id } });
    await this.prisma.hotelKnowledgeSource.delete({ where: { id } });
    return { ok: true };
  }

  private isOwnSource(
    actor: AuthPrincipal,
    row: { branchId: string | null; vpAccountId: string | null },
  ) {
    const own = this.ownLayer(actor);
    return row.branchId === own.layer.branchId && row.vpAccountId === own.layer.vpAccountId;
  }

  private async requireVisibleSource(actor: AuthPrincipal, id: string) {
    const row = await this.prisma.hotelKnowledgeSource.findUnique({ where: { id } });
    if (!row || row.hotelId !== actor.hotel_id) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "这条生成记录不存在");
    }
    if (this.isOwnSource(actor, row)) return row;
    // 上级只在能进入这家分店时，查看分店自己的记录；看不到上级或其他层
    if (row.branchId && !row.vpAccountId) {
      if (actor.role === AccountRole.HOTEL_OWNER) return row;
      if (actor.role === AccountRole.HOTEL_VP && (actor.managed_branch_ids ?? []).includes(row.branchId)) {
        return row;
      }
    }
    throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "不能查看这条生成记录");
  }

  async removeFact(actor: AuthPrincipal, id: string) {
    this.assertCanManage(actor);
    const row = await this.prisma.hotelKnowledgeFact.findUnique({ where: { id } });
    if (!row || row.hotelId !== actor.hotel_id || !row.active) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "这条知识点不存在");
    }
    if (row.sourceId) await this.requireVisibleSource(actor, row.sourceId);
    else if (!this.isOwnSource(actor, row)) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "不能修改这一层的知识点");
    }
    await this.prisma.hotelKnowledgeFact.update({ where: { id }, data: { active: false } });
    return { ok: true };
  }

  /** 对客：按分店上级链拼知识库，供模型优先依据作答 */
  async promptForBranch(hotelId: string, branchId: string): Promise<string> {
    const layers = await this.branchChain(hotelId, branchId);
    const lines: string[] = [];
    for (const layer of layers) {
      const rows = await this.prisma.hotelKnowledgeFact.findMany({
        where: { ...this.layerWhere(hotelId, layer.key), active: true },
        orderBy: { createdAt: "asc" },
        take: 80,
      });
      for (const row of rows) {
        const who = row.branchId ? "本店" : row.vpAccountId ? "副总" : "酒店";
        const note = row.note ? `（${row.note}）` : "";
        lines.push(`- [${who}] ${row.subject}｜${row.predicate}｜${row.objectText}${note}`);
      }
    }
    if (!lines.length) return "";
    return [
      "【本店信息知识库】客人问酒店特色、介绍、设施、价格政策或常见问题时，优先依据下面的知识点回答，不要编造清单里没有的细节。上下级说法冲突时，以更具体的一层为准（本店优先于副总，副总优先于酒店）。",
      ...lines.slice(0, 120),
    ].join("\n");
  }
}

function norm(value: string): string {
  return value.replace(/\s+/g, "").toLowerCase();
}

function factKey(subject: string, predicate: string): string {
  return `${norm(subject)}|${norm(predicate)}`.slice(0, 180);
}

function hashEmbed(text: string, dims = 48): number[] {
  const vector = new Array<number>(dims).fill(0);
  const value = text.toLowerCase();
  for (let i = 0; i < value.length - 1; i += 1) {
    const bucket = (value.charCodeAt(i) * 131 + value.charCodeAt(i + 1)) % dims;
    vector[bucket] = (vector[bucket] ?? 0) + 1;
  }
  const length = Math.sqrt(vector.reduce((sum, item) => sum + item * item, 0)) || 1;
  return vector.map((item) => Number((item / length).toFixed(5)));
}

function parseFacts(raw: string): FactDraft[] {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) throw new Error("模型没有返回知识点");
    json = JSON.parse(match[0]);
  }
  const list = Array.isArray(json)
    ? json
    : json && typeof json === "object" && Array.isArray((json as { facts?: unknown }).facts)
      ? (json as { facts: unknown[] }).facts
      : [];
  const facts: FactDraft[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const row = item as { subject?: unknown; predicate?: unknown; object?: unknown; note?: unknown };
    const subject = String(row.subject ?? "").trim();
    const predicate = String(row.predicate ?? "").trim();
    const object = String(row.object ?? "").trim();
    const note = String(row.note ?? "").trim();
    if (!subject || !predicate || !object) continue;
    facts.push({
      subject: subject.slice(0, 40),
      predicate: predicate.slice(0, 40),
      object: object.slice(0, 240),
      note: note.slice(0, 80),
    });
    if (facts.length >= 40) break;
  }
  return facts;
}
