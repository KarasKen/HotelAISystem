import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AccountRole, ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AuditActions, AuditService } from "../audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";
import {
  AVATAR_RULE_LIMITS,
  DEFAULT_AVATAR_RULES,
  composeAvatarPrompt,
  type AvatarRules,
} from "./avatar-rules.defaults";

const SETTING_KEY = "avatar_generation_rules";

export type AvatarRulesView = {
  rules: AvatarRules;
  defaults: AvatarRules;
  /** true = 还没人改过，正在用出厂默认 */
  is_default: boolean;
  updated_at: string | null;
};

function checkText(label: string, value: unknown): string {
  if (typeof value !== "string") {
    throw new PersistenceError(ErrorReasonCode.VALIDATION_FAILED, `${label}必须是文本`);
  }
  const text = value.trim();
  if (text.length < AVATAR_RULE_LIMITS.textMin || text.length > AVATAR_RULE_LIMITS.textMax) {
    throw new PersistenceError(
      ErrorReasonCode.VALIDATION_FAILED,
      `${label}长度需在 ${AVATAR_RULE_LIMITS.textMin}~${AVATAR_RULE_LIMITS.textMax} 字之间`,
    );
  }
  return text;
}

function checkSize(label: string, value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (
    !Number.isInteger(n) ||
    n < AVATAR_RULE_LIMITS.sizeMin ||
    n > AVATAR_RULE_LIMITS.sizeMax
  ) {
    throw new PersistenceError(
      ErrorReasonCode.VALIDATION_FAILED,
      `${label}需为 ${AVATAR_RULE_LIMITS.sizeMin}~${AVATAR_RULE_LIMITS.sizeMax} 之间的整数（像素）`,
    );
  }
  return n;
}

/** 解析库里存的 JSON；缺字段 / 脏数据的部分回落到默认，保证永远拿到完整规矩 */
function normalizeStored(value: unknown): AvatarRules {
  const raw = (value && typeof value === "object" ? value : {}) as Partial<
    Record<keyof AvatarRules, unknown>
  >;
  const text = (v: unknown, fallback: string) =>
    typeof v === "string" && v.trim().length >= AVATAR_RULE_LIMITS.textMin ? v.trim() : fallback;
  const size = (v: unknown, fallback: number) =>
    typeof v === "number" &&
    Number.isInteger(v) &&
    v >= AVATAR_RULE_LIMITS.sizeMin &&
    v <= AVATAR_RULE_LIMITS.sizeMax
      ? v
      : fallback;
  return {
    style_rule: text(raw.style_rule, DEFAULT_AVATAR_RULES.style_rule),
    turnaround_rule: text(raw.turnaround_rule, DEFAULT_AVATAR_RULES.turnaround_rule),
    canvas_width: size(raw.canvas_width, DEFAULT_AVATAR_RULES.canvas_width),
    canvas_height: size(raw.canvas_height, DEFAULT_AVATAR_RULES.canvas_height),
  };
}

/** AI 形象生成总规矩：读（生成时用）/ 改 / 恢复默认（系统、运营管理员） */
@Injectable()
export class AvatarRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private assertAdmin(actor: AuthPrincipal) {
    if (actor.role !== AccountRole.SYSTEM_ADMIN && actor.role !== AccountRole.OPS_ADMIN) {
      throw new PersistenceError(
        ErrorReasonCode.FORBIDDEN,
        "只有系统管理员或运营管理员可以管理形象生成规矩",
      );
    }
  }

  /** 生成形象时调用（服务内部用，不做角色校验） */
  async getRules(): Promise<AvatarRules> {
    const row = await this.prisma.systemSetting.findUnique({ where: { key: SETTING_KEY } });
    return row ? normalizeStored(row.value) : { ...DEFAULT_AVATAR_RULES };
  }

  /** 总规矩 + 角色设定，拼成发给生图模型的完整提示词 */
  async buildPrompt(
    characterDescription: string,
    kind: "front" | "turnaround" = "front",
  ): Promise<{ prompt: string; width: number; height: number }> {
    const rules = await this.getRules();
    return {
      prompt: composeAvatarPrompt(rules, characterDescription, kind),
      width: rules.canvas_width,
      height: rules.canvas_height,
    };
  }

  async view(actor: AuthPrincipal): Promise<AvatarRulesView> {
    this.assertAdmin(actor);
    const row = await this.prisma.systemSetting.findUnique({ where: { key: SETTING_KEY } });
    return {
      rules: row ? normalizeStored(row.value) : { ...DEFAULT_AVATAR_RULES },
      defaults: { ...DEFAULT_AVATAR_RULES },
      is_default: !row,
      updated_at: row?.updatedAt.toISOString() ?? null,
    };
  }

  async update(
    actor: AuthPrincipal,
    input: Partial<Record<keyof AvatarRules, unknown>>,
  ): Promise<AvatarRulesView> {
    this.assertAdmin(actor);
    const current = await this.getRules();
    const next: AvatarRules = {
      style_rule:
        input.style_rule === undefined ? current.style_rule : checkText("总规矩", input.style_rule),
      turnaround_rule:
        input.turnaround_rule === undefined
          ? current.turnaround_rule
          : checkText("三视图补充规矩", input.turnaround_rule),
      canvas_width:
        input.canvas_width === undefined
          ? current.canvas_width
          : checkSize("画布宽度", input.canvas_width),
      canvas_height:
        input.canvas_height === undefined
          ? current.canvas_height
          : checkSize("画布高度", input.canvas_height),
    };
    await this.prisma.systemSetting.upsert({
      where: { key: SETTING_KEY },
      create: { key: SETTING_KEY, value: next, updatedByAccountId: actor.account_id },
      update: { value: next, updatedByAccountId: actor.account_id },
    });
    await this.audit.append({
      actor,
      action: AuditActions.SENSITIVE_ACCESS,
      targetType: "system_setting",
      targetId: SETTING_KEY,
      afterSummary: {
        purpose: "system.avatar_rules.update",
        canvas: `${next.canvas_width}x${next.canvas_height}`,
        style_rule_length: next.style_rule.length,
        turnaround_rule_length: next.turnaround_rule.length,
      },
    });
    return this.view(actor);
  }

  /** 恢复出厂默认：删掉自定义行 */
  async reset(actor: AuthPrincipal): Promise<AvatarRulesView> {
    this.assertAdmin(actor);
    await this.prisma.systemSetting.deleteMany({ where: { key: SETTING_KEY } });
    await this.audit.append({
      actor,
      action: AuditActions.SENSITIVE_ACCESS,
      targetType: "system_setting",
      targetId: SETTING_KEY,
      afterSummary: { purpose: "system.avatar_rules.reset" },
    });
    return this.view(actor);
  }
}
