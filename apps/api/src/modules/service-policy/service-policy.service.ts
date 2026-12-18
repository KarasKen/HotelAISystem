import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AuditActions, AuditService } from "../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";

export type PolicyKind = "service" | "forbidden" | "rule";
const KINDS: PolicyKind[] = ["service", "forbidden", "rule"];
const MAX_PER_SCOPE = 100;

/** 系统默认就提供的服务方向（老板 / 经理不用逐个登记；想关掉哪个，在「禁止类目」里登记即可，禁止优先） */
export const BASELINE_SERVICE_CATEGORIES = [
  "送物（毛巾、拖鞋、洗漱用品、纯净水等）",
  "客房清扫 / 保洁 / 换床品",
  "送餐 / 点餐",
  "设施报修",
] as const;

export type BranchPolicy = {
  services: Array<{ id: string; title: string; note: string; scope: "branch" | "hotel" }>;
  forbidden: Array<{ id: string; title: string; note: string; scope: "branch" | "hotel" }>;
  rules: Array<{ id: string; title: string; note: string; scope: "branch" | "hotel" }>;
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

  /** 解析要操作的范围：经理/副总限管辖分店；老板可指定分店，不指定 = 全酒店通用 */
  private resolveScope(actor: AuthPrincipal, requestedBranchId?: string | null): string | null {
    if (actor.role === AccountRole.BRANCH_ADMIN) {
      if (!actor.branch_id) {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "当前账号没有所属分店");
      }
      if (requestedBranchId && requestedBranchId !== actor.branch_id) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能维护自己所在分店的设置");
      }
      return actor.branch_id;
    }
    if (actor.role === AccountRole.HOTEL_VP) {
      const ids = actor.managed_branch_ids ?? [];
      const branchId = requestedBranchId?.trim() || null;
      if (!branchId) {
        throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, "副总请先选择管辖分店再维护设置");
      }
      if (!ids.includes(branchId)) {
        throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "只能维护管辖分店的设置");
      }
      return branchId;
    }
    return requestedBranchId?.trim() || null;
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

  /** 读取一个范围的设置：分店自己的 + 全酒店通用的 */
  async load(hotelId: string, branchId: string | null): Promise<BranchPolicy> {
    const rows = await this.prisma.servicePolicy.findMany({
      where: {
        hotelId,
        OR: branchId ? [{ branchId }, { branchId: null }] : [{ branchId: null }],
      },
      orderBy: { createdAt: "asc" },
    });
    const out: BranchPolicy = { services: [], forbidden: [], rules: [] };
    for (const row of rows) {
      const item = {
        id: row.id,
        title: row.title,
        note: row.note,
        scope: row.branchId ? ("branch" as const) : ("hotel" as const),
      };
      if (row.kind === "service") out.services.push(item);
      else if (row.kind === "forbidden") out.forbidden.push(item);
      else if (row.kind === "rule") out.rules.push(item);
    }
    return out;
  }

  /** 管理端查看 */
  async list(actor: AuthPrincipal, requestedBranchId?: string | null) {
    this.assertCanManage(actor);
    const branchId = this.resolveScope(actor, requestedBranchId);
    await this.assertBranchInHotel(actor, branchId);
    const policy = await this.load(actor.hotel_id as string, branchId);
    let scopeLabel = "全酒店通用";
    if (branchId) {
      const branch = await this.prisma.hotelBranch.findUnique({
        where: { id: branchId },
        select: { displayName: true },
      });
      scopeLabel = branch?.displayName ?? "本分店";
    }
    return {
      branch_id: branchId,
      scope_label: scopeLabel,
      baseline_services: [...BASELINE_SERVICE_CATEGORIES],
      ...policy,
    };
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
    const branchId = this.resolveScope(actor, input.branch_id);
    await this.assertBranchInHotel(actor, branchId);

    const same = await this.prisma.servicePolicy.findMany({
      where: { hotelId: actor.hotel_id as string, branchId },
      select: { kind: true, title: true },
    });
    if (same.length >= MAX_PER_SCOPE) {
      throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, `这个范围最多登记 ${MAX_PER_SCOPE} 条`);
    }
    if (same.some((row) => row.kind === kind && row.title === title)) {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "已经登记过了");
    }
    // 分店要同时对照总部统一设置：分店继承它们，不能重复登记，也不能唱反调
    const inherited = branchId
      ? await this.prisma.servicePolicy.findMany({
          where: { hotelId: actor.hotel_id as string, branchId: null },
          select: { kind: true, title: true },
        })
      : [];
    if (inherited.some((row) => row.kind === kind && row.title === title)) {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "总部已统一登记过了，本店自动继承，不用重复添加");
    }
    if (kind !== "rule" && inherited.some((row) => row.kind === "forbidden" && row.title === title)) {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "总部已统一禁止这个类目，分店不能再登记为服务");
    }
    // 同一个名字不能既「提供」又「禁止」，避免 AI 无所适从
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
        hotelId: actor.hotel_id as string,
        branchId,
        kind,
        title,
        note,
        createdByAccountId: actor.account_id,
      },
    });
    await this.audit.append({
      actor,
      branchId,
      action: AuditActions.CONFIG_PUBLISH,
      targetType: "service_policy",
      targetId: row.id,
      afterSummary: { op: "add", kind, title },
    });
    return { id: row.id };
  }

  async remove(actor: AuthPrincipal, id: string) {
    this.assertCanManage(actor);
    const row = await this.prisma.servicePolicy.findUnique({ where: { id } });
    if (!row || row.hotelId !== actor.hotel_id) {
      throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "该条设置不存在");
    }
    // 经理只能删自己分店的；全酒店通用的只有老板能删
    if (actor.role === AccountRole.BRANCH_ADMIN && row.branchId !== actor.branch_id) {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "全酒店通用的设置只能由老板修改");
    }
    await this.prisma.servicePolicy.delete({ where: { id } });
    await this.audit.append({
      actor,
      branchId: row.branchId,
      action: AuditActions.CONFIG_PUBLISH,
      targetType: "service_policy",
      targetId: id,
      beforeSummary: { kind: row.kind, title: row.title },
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
  buildPromptContext(policy: BranchPolicy, now = new Date()): string {
    const fmt = (item: { title: string; note: string }) => (item.note ? `${item.title}（${item.note}）` : item.title);
    const clock = new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      dateStyle: "medium",
      timeStyle: "short",
      hour12: false,
    }).format(now);
    const lines = [
      "【本分店服务设置】回答客人、判断是否下任务之前必须先对照：",
      `当前时间（北京时间）：${clock}`,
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