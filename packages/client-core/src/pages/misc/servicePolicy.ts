import { useCallback, useEffect, useMemo, useState } from "react";
import { errorMessage, useApi, usePlatform } from "../../client";
import type { Session } from "../../session";

export type PolicyKind = "service" | "forbidden" | "rule";

type PolicyItemDto = { id: string; title: string; note: string; scope: "branch" | "hotel" };
type PolicyResponse = {
  branch_id: string | null;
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
  /** 「全酒店通用」等来源标记；本分店自己的为空串 */
  scopeText: string;
  /** 继承自总部的统一设置：分店模式下只读、不可删，界面用锁定样式 */
  inherited: boolean;
  /** 全酒店通用：删除会影响所有分店（老板全局模式下的标签都是） */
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
    title: "服务类目",
    hint: "本店能提供的服务方向，写方向即可（如 按摩、洗衣、叫车）。客人提的需求属于这些方向，AI 就会直接下任务。",
    inputPlaceholder: "输入类目回车添加，如 洗衣（想加说明：洗衣：22点前下单）",
    addLabel: "添加",
    emptyText: "还没有额外登记的类目（系统默认的送物、清扫、送餐、报修一直可用）。",
  },
  forbidden: {
    title: "禁止类目",
    hint: "本店明令不提供的服务。客人提出时，AI 会礼貌回绝，不会下任务。优先级高于服务类目。",
    inputPlaceholder: "输入类目回车添加，如 代购烟酒（想写原因：代购烟酒：法规限制）",
    addLabel: "添加",
    emptyText: "还没有登记禁止类目。",
  },
  rule: {
    title: "酒店规矩",
    hint: "AI 回答客人、判断能不能办之前都会先看这些规矩，如时段限制、收费说明。",
    inputPlaceholder: "写一条规矩回车添加，如 22:00 后不提供送餐",
    addLabel: "添加",
    emptyText: "还没有酒店规矩。",
  },
};

/**
 * 服务类目 / 禁止类目 / 酒店规矩（老板、经理维护）。
 * AI 回答客人和生成任务前会先对照这里：类目内 → 下任务；禁止 → 礼貌回绝；都不在 → 礼貌告知并转达，生成说明情况的任务。
 * activeRegion：老板当前选中的分店（"all" = 全酒店通用）；经理固定是自己所在分店。
 */
export function useServicePolicy(session: Session, activeRegion = "all") {
  const api = useApi();
  const isOwner = session.role === "hotel_owner" || session.role === "hotel_vp";
  const branchId = isOwner && activeRegion !== "all" ? activeRegion : null;
  /** 分店模式（老板切到某分店 / 经理）：总部统一设置只读继承；老板全局模式：改的就是总部统一设置 */
  const inheritedMode = !isOwner || branchId !== null;
  const [data, setData] = useState<PolicyResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { ui } = usePlatform();
  const [drafts, setDrafts] = useState<Record<PolicyKind, string>>({ service: "", forbidden: "", rule: "" });

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setData(
        await api<PolicyResponse>("/v1/service-policies", branchId ? { query: { branch_id: branchId } } : {}),
      );
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "加载失败"));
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
        setNotice("已保存，AI 下一次回答客人时就会按新设置判断。");
        await reload();
      } catch (err) {
        setError(errorMessage(err, "保存失败"));
      } finally {
        setBusy(false);
      }
    },
    [api, branchId, drafts, reload],
  );

  const remove = useCallback(
    async (item: PolicyItemView) => {
      const prompt = item.hotelWide
        ? `「${item.label}」是全酒店通用的，删除后所有分店都会受影响，确定删除？`
        : `确定删除「${item.label}」？`;
      if (!(await ui.confirm(prompt))) return;
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        await api(`/v1/service-policies/${item.id}`, { method: "DELETE" });
        await reload();
      } catch (err) {
        setError(errorMessage(err, "删除失败"));
      } finally {
        setBusy(false);
      }
    },
    [api, reload, ui],
  );

  const toItems = useCallback(
    (rows: PolicyItemDto[]): PolicyItemView[] =>
      rows.map((row) => ({
        id: row.id,
        title: row.title,
        note: row.note,
        label: row.note ? `${row.title}（${row.note}）` : row.title,
        hotelWide: row.scope === "hotel",
        inherited: row.scope === "hotel" && inheritedMode,
        scopeText: row.scope === "hotel" && inheritedMode ? "总部统一" : "",
        // 分店模式只能删本店自己的；总部统一设置只在老板的全局模式下可删
        canDelete: row.scope === "branch" || (isOwner && !inheritedMode),
      })),
    [inheritedMode],
  );

  const sections = useMemo<PolicySectionView[]>(() => {
    const rowsOf: Record<PolicyKind, PolicyItemDto[]> = {
      service: data?.services ?? [],
      forbidden: data?.forbidden ?? [],
      rule: data?.rules ?? [],
    };
    return (["service", "forbidden", "rule"] as const).map((kind) => ({
      kind,
      ...SECTION_META[kind],
      items: toItems(rowsOf[kind]),
      draft: drafts[kind],
      setDraft: (value: string) => setDraft(kind, value),
      canAdd: !busy && drafts[kind].trim() !== "",
      add: () => add(kind),
    }));
  }, [data, drafts, busy, toItems, setDraft, add]);

  return {
    title: "服务类目与规矩",
    description: "AI 回答客人、生成任务之前，会先对照这里：在服务类目里就下任务；是禁止类目就礼貌回绝；都不在，就礼貌告知并帮客人转达，同时生成一条说明情况的任务。",
    scopeText: data
      ? inheritedMode
        ? `当前范围：${data.scope_label}（只对本店生效）。带「总部统一」的标签是总部设置，这里只能看、不能删；本店可以在此基础上自行补充。`
        : "当前范围：全酒店统一设置。所有分店自动继承，分店只能查看、不能删除，但可以自行补充；要单独管某个分店，请在左上角切换到该分店。"
      : "",
    baselineText: data ? `系统默认已提供：${data.baseline_services.join("、")}` : "",
    sections,
    loading,
    error,
    notice,
    remove,
  };
}

export type ServicePolicyState = ReturnType<typeof useServicePolicy>;