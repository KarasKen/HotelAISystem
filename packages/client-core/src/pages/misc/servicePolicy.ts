import { useCallback, useEffect, useMemo, useState } from "react";
import { errorMessage, useApi, usePlatform } from "../../client";
import { t, tk } from "../../i18n";
import type { Session } from "../../session";

export type PolicyKind = "service" | "forbidden" | "rule";
export type PolicyScope = "branch" | "hotel" | "vp";
export type PolicyView = "hotel_global" | "vp_global" | "branch";

type PolicyItemDto = { id: string; title: string; note: string; scope: PolicyScope };
type PolicyResponse = {
  branch_id: string | null;
  view?: PolicyView;
  scope_label: string;
  baseline_services: string[];
  services: PolicyItemDto[];
  forbidden: PolicyItemDto[];
  rules: PolicyItemDto[];
};

export type PolicyItemView = {
  id: string;
  title: string;
  note: string;
  /** 标签上显示的文字：有说明时为「名称（说明）」 */
  label: string;
  /** 「总部统一」「副总统一」等来源标记；本层可编的为空串 */
  scopeText: string;
  /** 继承自上级：只读、不可删，界面用锁定样式 */
  inherited: boolean;
  /** 继承项的悬停说明（谁设置的、该找谁改）；非继承为 null */
  lockHint: string | null;
  /** 全酒店 / 副总总设置：删除会影响下级 */
  hotelWide: boolean;
  canDelete: boolean;
};

export type PolicySectionView = {
  kind: PolicyKind;
  title: string;
  hint: string;
  /** 输入框提示：输入后回车添加标签 */
  inputPlaceholder: string;
  addLabel: string;
  emptyText: string;
  items: PolicyItemView[];
  draft: string;
  setDraft: (value: string) => void;
  canAdd: boolean;
  add: () => Promise<void>;
};

const SECTION_META: Record<
  PolicyKind,
  Pick<PolicySectionView, "title" | "hint" | "inputPlaceholder" | "addLabel" | "emptyText">
> = {
  service: {
    title: tk("服务类目"),
    hint: tk("本店能提供的服务方向，写方向即可（如 按摩、洗衣、叫车）。客人提的需求属于这些方向，AI 就会直接下任务。"),
    inputPlaceholder: tk("输入类目回车添加，如 洗衣（想加说明：洗衣：22点前下单）"),
    addLabel: tk("添加"),
    emptyText: tk("还没有额外登记的类目（系统默认的送物、清扫、送餐、报修一直可用）。"),
  },
  forbidden: {
    title: tk("禁止类目"),
    hint: tk("本店明令不提供的服务。客人提出时，AI 会礼貌回绝，不会下任务。优先级高于服务类目。"),
    inputPlaceholder: tk("输入类目回车添加，如 代购烟酒（想写原因：代购烟酒：法规限制）"),
    addLabel: tk("添加"),
    emptyText: tk("还没有登记禁止类目。"),
  },
  rule: {
    title: tk("酒店规矩"),
    hint: tk("AI 回答客人、判断能不能办之前都会先看这些规矩，如时段限制、收费说明。"),
    inputPlaceholder: tk("写一条规矩回车添加，如 22:00 后不提供送餐"),
    addLabel: tk("添加"),
    emptyText: tk("还没有酒店规矩。"),
  },
};

function sectionMeta(kind: PolicyKind): Pick<PolicySectionView, "title" | "hint" | "inputPlaceholder" | "addLabel" | "emptyText"> {
  const meta = SECTION_META[kind];
  return {
    title: t(meta.title),
    hint: t(meta.hint),
    inputPlaceholder: t(meta.inputPlaceholder),
    addLabel: t(meta.addLabel),
    emptyText: t(meta.emptyText),
  };
}

function scopeLabelText(scope: PolicyScope): string {
  if (scope === "hotel") return t("总部统一");
  if (scope === "vp") return t("副总统一");
  return "";
}

/**
 * 服务类目 / 禁止类目 / 酒店规矩（老板、副总、经理维护）。
 * 三层：老板总设置 → 副总总设置 → 分店补充；分店同时继承老板与所属副总。
 * activeRegion：老板/副总当前选中的分店（"all" = 各自总设置）；经理固定本店。
 */
export function useServicePolicy(session: Session, activeRegion = "all") {
  const api = useApi();
  const isElevated = session.role === "hotel_owner" || session.role === "hotel_vp";
  const branchId = isElevated && activeRegion !== "all" ? activeRegion : null;
  const [data, setData] = useState<PolicyResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { ui } = usePlatform();
  const [drafts, setDrafts] = useState<Record<PolicyKind, string>>({ service: "", forbidden: "", rule: "" });

  const view: PolicyView =
    data?.view ??
    (session.role === "branch_admin"
      ? "branch"
      : branchId
        ? "branch"
        : session.role === "hotel_vp"
          ? "vp_global"
          : "hotel_global");

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setData(
        await api<PolicyResponse>("/v1/service-policies", branchId ? { query: { branch_id: branchId } } : {}),
      );
      setError(null);
    } catch (err) {
      setError(errorMessage(err, t("加载失败")));
    } finally {
      setLoading(false);
    }
  }, [api, branchId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const setDraft = useCallback((kind: PolicyKind, value: string) => {
    setDrafts((prev) => ({ ...prev, [kind]: value }));
  }, []);

  const add = useCallback(
    async (kind: PolicyKind) => {
      // 「名称：说明」写法：冒号后面是补充说明（规矩整句当正文）
      const raw = drafts[kind].trim();
      const split = kind === "rule" ? -1 : raw.search(/[：:|｜]/);
      const title = split >= 0 ? raw.slice(0, split).trim() : raw;
      const note = split >= 0 ? raw.slice(split + 1).trim() : "";
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        await api("/v1/service-policies", {
          method: "POST",
          body: { kind, title, note, ...(branchId ? { branch_id: branchId } : {}) },
        });
        setDrafts((prev) => ({ ...prev, [kind]: "" }));
        setNotice(t("已保存，AI 下一次回答客人时就会按新设置判断。"));
        await reload();
      } catch (err) {
        setError(errorMessage(err, t("保存失败")));
      } finally {
        setBusy(false);
      }
    },
    [api, branchId, drafts, reload],
  );

  const remove = useCallback(
    async (item: PolicyItemView) => {
      const prompt = item.hotelWide
        ? t("「{label}」是上级统一设置，删除后下级分店都会受影响，确定删除？", { label: item.label })
        : t("确定删除「{label}」？", { label: item.label });
      if (!(await ui.confirm(prompt))) return;
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        await api(`/v1/service-policies/${item.id}`, { method: "DELETE" });
        await reload();
      } catch (err) {
        setError(errorMessage(err, t("删除失败")));
      } finally {
        setBusy(false);
      }
    },
    [api, reload, ui],
  );

  const toItems = useCallback(
    (rows: PolicyItemDto[]): PolicyItemView[] =>
      rows.map((row) => {
        const inherited =
          (view === "vp_global" && row.scope === "hotel") ||
          (view === "branch" && (row.scope === "hotel" || row.scope === "vp"));
        const canDelete =
          !inherited &&
          (row.scope === "branch" ||
            (row.scope === "vp" && view === "vp_global") ||
            (row.scope === "hotel" && view === "hotel_global" && session.role === "hotel_owner"));
        return {
          id: row.id,
          title: row.title,
          note: row.note,
          label: row.note ? `${row.title}（${row.note}）` : row.title,
          hotelWide: row.scope === "hotel" || row.scope === "vp",
          inherited,
          scopeText: inherited ? scopeLabelText(row.scope) : "",
          lockHint: !inherited
            ? null
            : row.scope === "vp"
              ? t("副总总设置，本店只能查看；要修改请副总在全局模式下操作")
              : t("老板总设置，下级只能查看；要修改请老板在全局模式下操作"),
          canDelete,
        };
      }),
    [view, session.role],
  );

  const sections = useMemo<PolicySectionView[]>(() => {
    const rowsOf: Record<PolicyKind, PolicyItemDto[]> = {
      service: data?.services ?? [],
      forbidden: data?.forbidden ?? [],
      rule: data?.rules ?? [],
    };
    return (["service", "forbidden", "rule"] as const).map((kind) => ({
      kind,
      ...sectionMeta(kind),
      items: toItems(rowsOf[kind]),
      draft: drafts[kind],
      setDraft: (value: string) => setDraft(kind, value),
      canAdd: !busy && drafts[kind].trim() !== "",
      add: () => add(kind),
    }));
  }, [data, drafts, busy, toItems, setDraft, add]);

  const scopeText = (() => {
    if (!data) return "";
    if (view === "vp_global") {
      return t(
        "当前范围：副总总设置。带「总部统一」的是老板设置，只能看、不能改；你在这里补充的条目，管辖分店会自动继承。切到管辖分店可再补本店条目。",
      );
    }
    if (view === "hotel_global") {
      return t(
        "当前范围：全酒店总设置。所有分店与副总层自动继承；分店/副总只能查看、不能删除，但可以自行补充。要单独管某个分店，请在左上角切换到该分店。",
      );
    }
    return t(
      "当前范围：{scope}（只对本店生效）。带「总部统一 / 副总统一」的标签是上级设置，这里只能看、不能删；本店可以在此基础上自行补充。",
      { scope: data.scope_label },
    );
  })();

  return {
    title: t("本店特色"),
    description: t(
      "本店特色包含服务类目、禁止类目、酒店规矩，以及本店信息知识库。AI 回答客人、生成任务之前会先对照类目与规矩；问到酒店介绍和常问问题时，再按上级链调用知识库。",
    ),
    scopeText,
    baselineText: data ? t("系统默认已提供：{list}", { list: data.baseline_services.join(t("、")) }) : "",
    sections,
    loading,
    error,
    notice,
    remove,
  };
}

export type ServicePolicyState = ReturnType<typeof useServicePolicy>;
