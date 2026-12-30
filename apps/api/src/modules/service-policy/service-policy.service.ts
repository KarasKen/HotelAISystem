import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AuditActions, AuditService } from "../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";
import { DEFAULT_BRANCH_TIMEZONE, formatHotelClock, safeBranchTimeZone } from "../../common/timezone";

export type PolicyKind = "service" | "forbidden" | "rule";
export type PolicyScope = "hotel" | "vp" | "branch";
const KINDS: PolicyKind[] = ["service", "forbidden", "rule"];
const MAX_PER_SCOPE = 100;

/** 系统默认就提供的服务方向（老板 / 经理不用逐个登记；想关掉哪个，在「禁止类目」里登记即可，禁止优先） */
export const BASELINE_SERVICE_CATEGORIES = [
  "送物（毛巾、拖鞋、洗漱用品、纯净水等）",
  "客房清扫 / 保洁 / 换床品",
  "送餐 / 点餐",
  "设施报修",
] as const;

export type PolicyItem = {
  id: string;
  title: string;
  note: string;
  scope: PolicyScope;
};

export type BranchPolicy = {
  services: PolicyItem[];
  forbidden: PolicyItem[];
  rules: PolicyItem[];
};

type WriteScope = {
  branchId: string | null;
  vpAccountId: string | null;
  /** 管理端展示模式 */
  view: "hotel_global" | "vp_global" | "branch";
};

/** 分店的服务类目 / 禁止类目 / 酒店规矩：增删查，以及给 AI 用的提示词与硬规则 */
@Injectable()
export class ServicePolicyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private assertCanManage(actor: AuthPrincipal) {
    if (
      actor.role !== AccountRole.HOTEL_OWNER &&
      actor.role !== AccountRole.HOTEL_VP &&
      actor.role !== AccountRole.BRANCH_ADMIN
    ) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只有酒店老板、副总或经理可以维护服务类目和规矩");
    }
    if (!actor.hotel_id || !actor.hotel_owner_id) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "请先选择酒店");
    }
  }

  /**
   * 解析写入范围：
   * - 老板全局 → hotel（branch/vp 皆空）
   * - 副总全局 → vp（branch 空 + vpAccountId）
   * - 老板/副总/经理指定分店 → branch
   */
  private resolveWriteScope(actor: AuthPrincipal, requestedBranchId?: string | null): WriteScope {
    if (actor.role === AccountRole.BRANCH_ADMIN) {
      if (!actor.branch_id) {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "当前账号没有所属分店");
      }
      if (requestedBranchId && requestedBranchId !== actor.branch_id) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能维护自己所在分店的设置");
      }
      return { branchId: actor.branch_id, vpAccountId: null, view: "branch" };
    }
    const branchId = requestedBranchId?.trim() || null;
    if (actor.role === AccountRole.HOTEL_VP) {
      if (!branchId) {
        return { branchId: null, vpAccountId: actor.account_id, view: "vp_global" };
      }
      if (!(actor.managed_branch_ids ?? []).includes(branchId)) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能维护管辖分店的设置");
      }
      return { branchId, vpAccountId: null, view: "branch" };
    }
    // 老板
    if (!branchId) {
      return { branchId: null, vpAccountId: null, view: "hotel_global" };
    }
    return { branchId, vpAccountId: null, view: "branch" };
  }

  private async assertBranchInHotel(actor: AuthPrincipal, branchId: string | null) {
    if (!branchId) return;
    const branch = await this.prisma.hotelBranch.findUnique({
      where: { id: branchId },
      select: { hotelId: true },
    });
    if (!branch || branch.hotelId !== actor.hotel_id) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "分店不存在");
    }
  }

  private async vpIdForBranch(branchId: string | null): Promise<string | null> {
    if (!branchId) return null;
    const branch = await this.prisma.hotelBranch.findUnique({
      where: { id: branchId },
      select: { managedByAccountId: true },
    });
    return branch?.managedByAccountId ?? null;
  }

  private rowScope(row: { branchId: string | null; vpAccountId: string | null }): PolicyScope {
    if (row.branchId) return "branch";
    if (row.vpAccountId) return "vp";
    return "hotel";
  }

  private toPolicy(rows: Array<{ id: string; title: string; note: string; branchId: string | null; vpAccountId: string | null; kind: string }>): BranchPolicy {
    const out: BranchPolicy = { services: [], forbidden: [], rules: [] };
    for (const row of rows) {
      const item: PolicyItem = {
        id: row.id,
        title: row.title,
        note: row.note,
        scope: this.rowScope(row),
      };
      if (row.kind === "service") out.services.push(item);
      else if (row.kind === "forbidden") out.forbidden.push(item);
      else if (row.kind === "rule") out.rules.push(item);
    }
    return out;
  }

  /**
   * 读取生效设置：
   * - 仅酒店：老板总设置
   * - 分店：老板总设置 + 该店所属副总总设置 + 本店补充
   */
  async load(hotelId: string, branchId: string | null): Promise<BranchPolicy> {
    const vpAccountId = await this.vpIdForBranch(branchId);
    const or: Array<{ branchId: string | null; vpAccountId: string | null }> = [
      { branchId: null, vpAccountId: null },
    ];
    if (branchId) {
      or.push({ branchId, vpAccountId: null });
      if (vpAccountId) {
        or.push({ branchId: null, vpAccountId });
      }
    }
    const rows = await this.prisma.servicePolicy.findMany({
      where: { hotelId, OR: or },
      orderBy: { createdAt: "asc" },
    });
    return this.toPolicy(rows);
  }

  /** 副总全局：老板总设置（只读）+ 本人副总总设置 */
  private async loadVpGlobal(hotelId: string, vpAccountId: string): Promise<BranchPolicy> {
    const rows = await this.prisma.servicePolicy.findMany({
      where: {
        hotelId,
        OR: [
          { branchId: null, vpAccountId: null },
          { branchId: null, vpAccountId },
        ],
      },
      orderBy: { createdAt: "asc" },
    });
    return this.toPolicy(rows);
  }

  /** 老板全局：只看/改老板层（不含各副总层） */
  private async loadHotelGlobal(hotelId: string): Promise<BranchPolicy> {
    const rows = await this.prisma.servicePolicy.findMany({
      where: { hotelId, branchId: null, vpAccountId: null },
      orderBy: { createdAt: "asc" },
    });
    return this.toPolicy(rows);
  }

  /** 管理端查看 */
  async list(actor: AuthPrincipal, requestedBranchId?: string | null) {
    this.assertCanManage(actor);
    const scope = this.resolveWriteScope(actor, requestedBranchId);
    await this.assertBranchInHotel(actor, scope.branchId);

    let policy: BranchPolicy;
    let scopeLabel: string;
    if (scope.view === "hotel_global") {
      policy = await this.loadHotelGlobal(actor.hotel_id as string);
      scopeLabel = "全酒店总设置";
    } else if (scope.view === "vp_global") {
      policy = await this.loadVpGlobal(actor.hotel_id as string, actor.account_id);
      scopeLabel = "副总总设置";
    } else {
      policy = await this.load(actor.hotel_id as string, scope.branchId);
      const branch = await this.prisma.hotelBranch.findUnique({
        where: { id: scope.branchId as string },
        select: { displayName: true },
      });
      scopeLabel = branch?.displayName ?? "本分店";
    }

    return {
      branch_id: scope.branchId,
      view: scope.view,
      scope_label: scopeLabel,
      baseline_services: [...BASELINE_SERVICE_CATEGORIES],
      ...policy,
    };
  }

  private async loadAncestorRows(
    hotelId: string,
    scope: WriteScope,
  ): Promise<Array<{ kind: string; title: string; scope: PolicyScope }>> {
    if (scope.view === "hotel_global") return [];
    if (scope.view === "vp_global") {
      const hotel = await this.prisma.servicePolicy.findMany({
        where: { hotelId, branchId: null, vpAccountId: null },
        select: { kind: true, title: true },
      });
      return hotel.map((row) => ({ ...row, scope: "hotel" as const }));
    }
    // branch：老板 + 所属副总
    const vpAccountId = await this.vpIdForBranch(scope.branchId);
    const or: Array<{ branchId: null; vpAccountId: string | null }> = [{ branchId: null, vpAccountId: null }];
    if (vpAccountId) or.push({ branchId: null, vpAccountId });
    const rows = await this.prisma.servicePolicy.findMany({
      where: { hotelId, OR: or },
      select: { kind: true, title: true, vpAccountId: true },
    });
    return rows.map((row) => ({
      kind: row.kind,
      title: row.title,
      scope: row.vpAccountId ? ("vp" as const) : ("hotel" as const),
    }));
  }

  async add(
    actor: AuthPrincipal,
    input: { kind?: string; title?: string; note?: string; branch_id?: string | null },
  ) {
    this.assertCanManage(actor);
    const kind = input.kind as PolicyKind;
    if (!KINDS.includes(kind)) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "类型不正确");
    }
    const title = (input.title ?? "").trim();
    const note = (input.note ?? "").trim();
    const maxTitle = kind === "rule" ? 200 : 30;
    if (!title) {
      throw new PersistenceError(
        ErrorReasonCode.VALIDATION_FAILED,
        kind === "rule" ? "请填写规矩内容" : "请填写类目名称",
      );
    }
    if (title.length > maxTitle) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, `内容不能超过 ${maxTitle} 字`);
    }
    if (note.length > 200) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "补充说明不能超过 200 字");
    }
    const scope = this.resolveWriteScope(actor, input.branch_id);
    await this.assertBranchInHotel(actor, scope.branchId);
    const hotelId = actor.hotel_id as string;

    const same = await this.prisma.servicePolicy.findMany({
      where: {
        hotelId,
        branchId: scope.branchId,
        vpAccountId: scope.vpAccountId,
      },
      select: { kind: true, title: true },
    });
    if (same.length >= MAX_PER_SCOPE) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, `这个范围最多登记 ${MAX_PER_SCOPE} 条`);
    }
    if (same.some((row) => row.kind === kind && row.title === title)) {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "已经登记过了");
    }

    const inherited = await this.loadAncestorRows(hotelId, scope);
    if (inherited.some((row) => row.kind === kind && row.title === title)) {
      const from = inherited.find((row) => row.kind === kind && row.title === title)?.scope;
      throw new PersistenceError(
        ErrorReasonCode.CONFLICT,
        from === "vp"
          ? "副总总设置已登记过了，本店自动继承，不用重复添加"
          : "总部已统一登记过了，下级自动继承，不用重复添加",
      );
    }
    if (kind !== "rule" && inherited.some((row) => row.kind === "forbidden" && row.title === title)) {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "上级已禁止这个类目，不能再登记为服务");
    }
    if (kind !== "rule") {
      const opposite = kind === "service" ? "forbidden" : "service";
      if (same.some((row) => row.kind === opposite && row.title === title)) {
        throw new PersistenceError(
          ErrorReasonCode.CONFLICT,
          kind === "service" ? "这个类目已在「禁止类目」里，请先删除再登记" : "这个类目已在「服务类目」里，请先删除再登记",
        );
      }
    }

    const row = await this.prisma.servicePolicy.create({
      data: {
        hotelOwnerId: actor.hotel_owner_id as string,
        hotelId,
        branchId: scope.branchId,
        vpAccountId: scope.vpAccountId,
        kind,
        title,
        note,
        createdByAccountId: actor.account_id,
      },
    });
    await this.audit.append({
      actor,
      branchId: scope.branchId,
      action: AuditActions.CONFIG_PUBLISH,
      targetType: "service_policy",
      targetId: row.id,
      afterSummary: {
        op: "add",
        kind,
        title,
        view: scope.view,
        vp_account_id: scope.vpAccountId,
      },
    });
    return { id: row.id };
  }

  async remove(actor: AuthPrincipal, id: string) {
    this.assertCanManage(actor);
    const row = await this.prisma.servicePolicy.findUnique({ where: { id } });
    if (!row || row.hotelId !== actor.hotel_id) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "该条设置不存在");
    }
    const rowScope = this.rowScope(row);

    if (actor.role === AccountRole.BRANCH_ADMIN) {
      if (rowScope !== "branch" || row.branchId !== actor.branch_id) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "上级统一设置只能由老板或副总修改");
      }
    } else if (actor.role === AccountRole.HOTEL_VP) {
      if (rowScope === "hotel") {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "老板总设置只能由老板修改");
      }
      if (rowScope === "vp" && row.vpAccountId !== actor.account_id) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能修改自己的副总总设置");
      }
      if (
        rowScope === "branch" &&
        row.branchId &&
        !(actor.managed_branch_ids ?? []).includes(row.branchId)
      ) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能删除管辖分店的设置");
      }
    }
    // 老板可删各层

    await this.prisma.servicePolicy.delete({ where: { id } });
    await this.audit.append({
      actor,
      branchId: row.branchId,
      action: AuditActions.CONFIG_PUBLISH,
      targetType: "service_policy",
      targetId: id,
      beforeSummary: { kind: row.kind, title: row.title, scope: rowScope },
      afterSummary: { op: "remove" },
    });
    return { ok: true };
  }

  // ───────────── 给 AI 用 ─────────────

  /** 禁止类目的硬规则：客人原话里直接出现禁止类目名，就不再走模型，直接礼貌回绝（省钱也稳） */
  matchForbidden(policy: BranchPolicy, text: string) {
    const t = text.replace(/\s+/g, "");
    return policy.forbidden.find((item) => item.title.length >= 2 && t.includes(item.title.replace(/\s+/g, ""))) ?? null;
  }

  forbiddenReply(item: { title: string; note: string }) {
    const why = item.note ? `（${item.note}）` : "";
    return `对不起呀，「${item.title}」这项本酒店不提供${why}。还有别的需要，您随时告诉我。`;
  }

  /** 拼给模型看的「本分店设置」，放在每次判断之前 */
  buildPromptContext(policy: BranchPolicy, now = new Date(), timeZone = DEFAULT_BRANCH_TIMEZONE): string {
    const fmt = (item: { title: string; note: string }) => (item.note ? `${item.title}（${item.note}）` : item.title);
    const tz = safeBranchTimeZone(timeZone);
    const clock = formatHotelClock(now, tz);
    const lines = [
      "【本分店服务设置】回答客人、判断是否下任务之前必须先对照：",
      `当前时间（酒店当地时间，${tz}）：${clock}`,
      `可提供的服务类目（只看方向，不必逐字相同）：${[...BASELINE_SERVICE_CATEGORIES, ...policy.services.map(fmt)].join("；")}`,
      `明令禁止的服务：${policy.forbidden.length ? policy.forbidden.map(fmt).join("；") : "（无）"}`,
      `酒店规矩：${policy.rules.length ? policy.rules.map((r, i) => `${i + 1}. ${fmt(r)}`).join(" ") : "（无）"}`,
      "判定规则（coverage 字段必填）：",
      "1) 客人要的东西/事情方向上属于「可提供的服务类目」，且不违反酒店规矩 → route=room_service，coverage=listed，reply_text 礼貌确认已安排。",
      "2) 属于「明令禁止」或违反酒店规矩 → route=chitchat，coverage=forbidden，reply_text 礼貌回绝并说明原因，可给替代建议，绝不能说已安排。",
      "3) 既不在可提供类目、也不在禁止范围（以上面的清单为准，清单里没有的才算，例如清单里没写的按摩、订票）→ route=relay，coverage=unlisted。reply_text 用礼貌语气，例如：“对不起呀，本酒店暂时没提供过这个服务，我去帮您问问，有消息马上告诉您。”staff_summary 要把客人具体想要什么写清楚。",
      "4) 只是询问政策/投诉/找人等，需要转述给工作人员 → route=relay，coverage=na；闲聊 → route=chitchat，coverage=na。",
      "只有 route=room_service 或 relay 才表示已经通知了酒店；route=chitchat 时绝不能说“已安排/已通知/马上给您送”。",
    ];
    return lines.join("\n");
  }
}
