import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorMessage, useApi } from "../../client";
import { useDraftState } from "../../drafts";
import { t, tk } from "../../i18n";
import { canPlayPreview, playPreviewMp3, stopPreview } from "../../voice/previewPlayer";
import type {
  OrgAiVoice,
  OrgAiVoiceCatalog,
  OrgAiVoiceGender,
  OrgAiVoicePreviewResponse,
} from "./aiVoices";
import {
  ORG_DEFAULT_AI_VOICE_SPEAKER_ID,
  ORG_EMPTY_AI_VOICE_FILTER,
  filterAiVoices,
  orgAiVoiceLabel,
  orgAiVoiceScenes,
  orgLocalizedOptions,
  type OrgAiVoiceFilter,
} from "./orgRules";

export const ORG_AI_VOICE_GENDER_FILTERS: ReadonlyArray<{ id: "all" | OrgAiVoiceGender; label: string }> = [
  { id: "all", label: tk("全部") },
  { id: "female", label: tk("女声") },
  { id: "male", label: tk("男声") },
];

/** 目录热更新：打开期间每 30 秒向后端对一次（后端会自动下线失效音色、上线恢复的音色） */
const CATALOG_REFRESH_MS = 30_000;
const DEFAULT_PREVIEW_LANGUAGE = "zh";

/** 列表每页条数 */
export const ORG_AI_VOICE_PAGE_SIZE = 8;

const EMPTY_VOICES: ReadonlyArray<OrgAiVoice> = [];
const EMPTY_LANGUAGES: OrgAiVoiceCatalog["languages"] = [];

/** 跨组件复用的最近一次目录，再次打开选择器时先有内容，不闪空 */
let cachedCatalog: OrgAiVoiceCatalog | null = null;

/**
 * 对客音色选择器：
 * - 音色列表来自后端目录，定时热更新；
 * - 每个音色可选语言试听，试听同时验证音色，失效的后端自动下线、这里立即从列表消失；
 * - 搜索 + 性别 + 场景筛选，筛选条件跟表单一起缓存。
 * `onSelect`：当前选中的音色被下线时，用它改选到可用音色。
 */
export function useAiVoicePicker(
  draftKey: string,
  selectedId: string,
  onSelect: (id: string) => void,
) {
  const api = useApi();
  const [filter, setFilter] = useDraftState<OrgAiVoiceFilter>(
    `${draftKey}:voice-filter`,
    ORG_EMPTY_AI_VOICE_FILTER,
  );
  const [previewLanguage, setPreviewLanguage] = useDraftState(
    `${draftKey}:voice-language`,
    DEFAULT_PREVIEW_LANGUAGE,
  );
  /** 选择面板是否展开：默认收起，只在外面显示「当前音色」 */
  const [open, setOpenRaw] = useDraftState(`${draftKey}:voice-open`, false);
  const [page, setPage] = useDraftState(`${draftKey}:voice-page`, 0);
  const [catalog, setCatalog] = useState<OrgAiVoiceCatalog | null>(cachedCatalog);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;

  const refresh = useCallback(async () => {
    try {
      const next = await api<OrgAiVoiceCatalog>("/v1/ai/voice/catalog");
      cachedCatalog = next;
      setCatalog((prev) => (prev && prev.version === next.version ? prev : next));
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err, t("音色列表加载失败")));
    }
  }, [api]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), CATALOG_REFRESH_MS);
    return () => {
      clearInterval(timer);
      stopPreview();
    };
  }, [refresh]);

  const allVoices: ReadonlyArray<OrgAiVoice> = catalog?.voices ?? EMPTY_VOICES;
  const languages = catalog?.languages ?? EMPTY_LANGUAGES;
  // 已选音色在外面常驻显示，列表里按筛选结果正常翻页，不再强塞选中项
  const voices = useMemo(() => filterAiVoices(allVoices, filter), [allVoices, filter]);
  const pageCount = Math.max(1, Math.ceil(voices.length / ORG_AI_VOICE_PAGE_SIZE));
  const safePage = Math.min(Math.max(0, page), pageCount - 1);
  const pageVoices = useMemo(
    () => voices.slice(safePage * ORG_AI_VOICE_PAGE_SIZE, (safePage + 1) * ORG_AI_VOICE_PAGE_SIZE),
    [voices, safePage],
  );
  const selectedVoice = useMemo(
    () => allVoices.find((item) => item.id === selectedId) ?? null,
    [allVoices, selectedId],
  );
  const scenes = useMemo(() => orgAiVoiceScenes(allVoices), [allVoices]);

  // 改筛选条件后回到第一页
  const setQuery = useCallback(
    (query: string) => {
      setFilter((prev) => ({ ...prev, query }));
      setPage(0);
    },
    [setFilter, setPage],
  );
  const setGender = useCallback(
    (gender: OrgAiVoiceFilter["gender"]) => {
      setFilter((prev) => ({ ...prev, gender }));
      setPage(0);
    },
    [setFilter, setPage],
  );
  const setScene = useCallback(
    (scene: string) => {
      setFilter((prev) => ({ ...prev, scene }));
      setPage(0);
    },
    [setFilter, setPage],
  );

  /** 展开 / 收起选择面板。展开时清掉筛选，并翻到当前音色所在的那一页，一眼能看到正在用的是哪个 */
  const setOpen = useCallback(
    (next: boolean) => {
      setOpenRaw(next);
      if (!next) return;
      setFilter(ORG_EMPTY_AI_VOICE_FILTER);
      const index = (catalogRef.current?.voices ?? []).findIndex((item) => item.id === selectedRef.current);
      setPage(index >= 0 ? Math.floor(index / ORG_AI_VOICE_PAGE_SIZE) : 0);
    },
    [setOpenRaw, setFilter, setPage],
  );

  const goPage = useCallback(
    (next: number) => setPage(Math.min(Math.max(0, next), pageCount - 1)),
    [setPage, pageCount],
  );

  /** 试听（同时验证音色）。失效音色：立即从本地列表移除，并把已选中的改选到可用音色。 */
  const preview = useCallback(
    async (voiceId: string) => {
      setPreviewNotice(null);
      if (!canPlayPreview()) {
        setPreviewNotice(t("当前设备暂不支持试听播放（网页端可试听）"));
        return;
      }
      stopPreview();
      setPreviewingId(voiceId);
      try {
        const result = await api<OrgAiVoicePreviewResponse>(
          `/v1/ai/voice/catalog/${encodeURIComponent(voiceId)}/preview`,
          { method: "POST", body: { language: previewLanguage } },
        );
        if (!result.ok) {
          setPreviewNotice(result.message);
          if (result.removed) {
            const prev = catalogRef.current;
            if (prev) {
              const next = { ...prev, voices: prev.voices.filter((item) => item.id !== voiceId) };
              cachedCatalog = next;
              setCatalog(next);
              if (selectedRef.current === voiceId) {
                const fallback =
                  next.voices.find((item) => item.id === ORG_DEFAULT_AI_VOICE_SPEAKER_ID) ??
                  next.voices[0];
                if (fallback) onSelectRef.current(fallback.id);
              }
            }
            void refresh();
          }
          return;
        }
        await playPreviewMp3(result.audio_base64);
      } catch (err) {
        setPreviewNotice(errorMessage(err, t("试听失败")));
      } finally {
        setPreviewingId((prev) => (prev === voiceId ? null : prev));
      }
    },
    [api, previewLanguage, refresh],
  );

  const stop = useCallback(() => {
    stopPreview();
    setPreviewingId(null);
  }, []);

  const loaded = catalog !== null;

  return {
    filter,
    setQuery,
    setGender,
    setScene,
    voices,
    /** 当前页要显示的音色 */
    pageVoices,
    page: safePage,
    pageCount,
    pageText: t("第 {page} / {total} 页", { page: safePage + 1, total: pageCount }),
    hasPrevPage: safePage > 0,
    hasNextPage: safePage < pageCount - 1,
    goPage,
    /** 选择面板展开状态 */
    open,
    setOpen,
    /** 当前选中的音色详情（目录里没有则为 null） */
    selectedVoice,
    allVoices,
    loaded,
    loadError,
    total: allVoices.length,
    genderOptions: orgLocalizedOptions(ORG_AI_VOICE_GENDER_FILTERS),
    /** 场景名来自服务端目录，原样显示 */
    scenes,
    countText: loaded
      ? t("共 {total} 个可用音色，当前显示 {shown} 个", { total: allVoices.length, shown: voices.length })
      : loadError ?? t("音色列表加载中…"),
    /** 试听语言（label 由服务端给出，不翻译） */
    languages,
    previewLanguage,
    setPreviewLanguage,
    previewingId,
    previewNotice,
    preview,
    stopPreview: stop,
    /** 展示名：目录里找不到（已被下线）会提示重选 */
    labelOf: (id: string | null | undefined) => orgAiVoiceLabel(id, allVoices, loaded),
  };
}

export type AiVoicePickerState = ReturnType<typeof useAiVoicePicker>;
