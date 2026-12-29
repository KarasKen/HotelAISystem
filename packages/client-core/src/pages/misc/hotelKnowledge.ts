import { useCallback, useEffect, useState } from "react";
import { errorMessage, useApi, usePlatform } from "../../client";
import { intlLocale, t, tk } from "../../i18n";
import type { Session } from "../../session";

export type KnowledgeScope = "hotel" | "vp" | "branch";

type FactDto = {
  id: string;
  subject: string;
  predicate: string;
  object: string;
  note: string;
  scope: KnowledgeScope;
  inherited: boolean;
  can_delete: boolean;
};

type SourceDto = {
  id: string;
  title: string;
  source_kind: string;
  file_name?: string;
  status: string;
  error: string;
  fact_count?: number;
  created_at: string;
  scope?: KnowledgeScope;
  inherited?: boolean;
  can_delete?: boolean;
  can_view?: boolean;
};

export type KnowledgePreview = {
  id: string;
  title: string;
  fileName: string;
  mime: string;
  kind: string;
  text: string;
  timeText: string;
  canDelete: boolean;
  dataUrl: string | null;
  facts: Array<{ id: string; line: string }>;
};

const SCOPE_TEXT: Record<KnowledgeScope, string> = {
  hotel: tk("总部统一"),
  vp: tk("副总统一"),
  branch: tk("本店"),
};

export function formatKnowledgeTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(intlLocale(), {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

export const KNOWLEDGE_FILE_ACCEPT =
  ".txt,.md,.csv,.tsv,.json,.xml,.html,.htm,.yaml,.yml,.rtf,.log,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.png,.jpg,.jpeg,.webp,.gif,.bmp,.xmind,.mm,.mmap,.opml,text/plain,application/pdf,image/*";

type KnowledgeResponse = {
  view: string;
  scope_label: string;
  own_layer: KnowledgeScope;
  hint: string;
  can_compose: boolean;
  facts: FactDto[];
  sources: SourceDto[];
};

export function useHotelKnowledge(session: Session, activeRegion = "all") {
  const api = useApi();
  const { ui } = usePlatform();
  const elevated = session.role === "hotel_owner" || session.role === "hotel_vp";
  const branchId = elevated && activeRegion !== "all" ? activeRegion : null;
  const [data, setData] = useState<KnowledgeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const [fileName, setFileName] = useState("");
  const [fileDataUrl, setFileDataUrl] = useState("");
  const [preview, setPreview] = useState<KnowledgePreview | null>(null);

  const reload = useCallback(async () => {
    try {
      setData(
        await api<KnowledgeResponse>(
          "/v1/hotel-knowledge",
          branchId ? { query: { branch_id: branchId } } : {},
        ),
      );
      setError(null);
    } catch (err) {
      setError(errorMessage(err, t("知识库加载失败")));
    }
  }, [api, branchId]);

  useEffect(() => {
    setPreview(null);
    void reload();
  }, [reload]);

  const setFile = useCallback((name: string, dataUrl: string) => {
    setFileName(name);
    setFileDataUrl(dataUrl);
  }, []);

  const clearFile = useCallback(() => {
    setFileName("");
    setFileDataUrl("");
  }, []);

  const submit = useCallback(async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api<{ added: number; replaced: number }>("/v1/hotel-knowledge", {
        method: "POST",
        body: {
          ...(branchId ? { branch_id: branchId } : {}),
          text: text.trim(),
          url: url.trim(),
          ...(fileDataUrl ? { file_name: fileName, file_data_url: fileDataUrl } : {}),
        },
      });
      setText("");
      setUrl("");
      setFileName("");
      setFileDataUrl("");
      setNotice(
        res.replaced
          ? t("已生成一条记录，写入 {added} 条知识点，并更新了 {replaced} 条互相矛盾的旧内容。", {
              added: res.added,
              replaced: res.replaced,
            })
          : t("已生成一条记录，写入 {added} 条知识点。", { added: res.added }),
      );
      await reload();
    } catch (err) {
      setError(errorMessage(err, t("上传失败")));
    } finally {
      setBusy(false);
    }
  }, [api, branchId, fileDataUrl, fileName, reload, text, url]);

  const removeFact = useCallback(
    async (id: string) => {
      if (!(await ui.confirm(t("确定从本层知识库删掉这条？")))) return;
      setBusy(true);
      setError(null);
      try {
        await api(`/v1/hotel-knowledge/facts/${id}`, { method: "DELETE" });
        await reload();
      } catch (err) {
        setError(errorMessage(err, t("删除失败")));
      } finally {
        setBusy(false);
      }
    },
    [api, reload, ui],
  );

  const openSource = useCallback(
    async (id: string) => {
      setBusy(true);
      setError(null);
      try {
        const row = await api<{
          id: string;
          title: string;
          file_name: string;
          mime: string;
          source_kind: string;
          text: string;
          created_at: string;
          can_delete: boolean;
          data_base64: string | null;
          facts: Array<{ id: string; subject: string; predicate: string; object: string; note: string }>;
        }>(`/v1/hotel-knowledge/sources/${id}`);
        setPreview({
          id: row.id,
          title: row.title,
          fileName: row.file_name,
          mime: row.mime,
          kind: row.source_kind,
          text: row.text,
          timeText: formatKnowledgeTime(row.created_at),
          canDelete: row.can_delete,
          dataUrl: row.data_base64 ? `data:${row.mime || "application/octet-stream"};base64,${row.data_base64}` : null,
          facts: row.facts.map((fact) => ({
            id: fact.id,
            line: `${fact.subject} · ${fact.predicate} · ${fact.object}${fact.note ? `（${fact.note}）` : ""}`,
          })),
        });
      } catch (err) {
        setError(errorMessage(err, t("原文件打开失败")));
      } finally {
        setBusy(false);
      }
    },
    [api],
  );

  const closePreview = useCallback(() => setPreview(null), []);

  const removeSource = useCallback(
    async (id: string) => {
      if (!(await ui.confirm(t("删除后，这条生成记录、原文件，以及它产出的知识图谱和向量都会一起去掉。确定删除？")))) return;
      setBusy(true);
      setError(null);
      try {
        await api(`/v1/hotel-knowledge/sources/${id}`, { method: "DELETE" });
        if (preview?.id === id) setPreview(null);
        await reload();
      } catch (err) {
        setError(errorMessage(err, t("删除失败")));
      } finally {
        setBusy(false);
      }
    },
    [api, preview?.id, reload, ui],
  );

  const canSubmit = !busy && (text.trim() !== "" || url.trim() !== "" || fileDataUrl !== "");

  return {
    title: t("本店信息知识库"),
    hint: data?.hint ?? t("下面只显示当前这一层自己的生成记录。"),
    canCompose: data?.can_compose !== false,
    text,
    setText,
    url,
    setUrl,
    fileName,
    setFile,
    clearFile,
    canSubmit,
    submit,
    busy,
    error,
    notice,
    records: (data?.sources ?? []).map((row) => ({
      ...row,
      timeText: formatKnowledgeTime(row.created_at),
      fileLabel: row.file_name?.trim() || "",
      scopeText: row.inherited && row.scope ? t(SCOPE_TEXT[row.scope]) : "",
      summary:
        row.status === "ready" ? t("产出 {n} 条知识点", { n: row.fact_count ?? 0 }) : row.error || t("整理失败"),
    })),
    preview,
    openSource,
    closePreview,
    removeSource,
    removeFact,
  };
}

export type HotelKnowledgeState = ReturnType<typeof useHotelKnowledge>;
