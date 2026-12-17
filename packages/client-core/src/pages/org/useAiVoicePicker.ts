import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorMessage, useApi } from "../../client";
import { useDraftState } from "../../drafts";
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
  type OrgAiVoiceFilter,
} from "./orgRules";

export const ORG_AI_VOICE_GENDER_FILTERS: ReadonlyArray<{ id: "all" | OrgAiVoiceGender; label: string }> = [
  { id: "all", label: "全部" },
  { id: "female", label: "女声" },
  { id: "male", label: "男声" },
];

/** 目录热更新：打开期间每 30 秒向后端对一次（后端会自动下线失效音色、上线恢复的音色） */
const CATALOG_REFRESH_MS = 30_000;
const DEFAULT_PREVIEW_LANGUAGE = "zh";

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
      setLoadError(errorMessage(err, "音色列表加载失败"));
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
  const voices = useMemo(
    () => filterAiVoices(allVoices, filter, selectedId),
    [allVoices, filter, selectedId],
  );
  const scenes = useMemo(() => orgAiVoiceScenes(allVoices), [allVoices]);

  const setQuery = useCallback(
    (query: string) => setFilter((prev) => ({ ...prev, query })),
    [setFilter],
  );
  const setGender = useCallback(
    (gender: OrgAiVoiceFilter["gender"]) => setFilter((prev) => ({ ...prev, gender })),
    [setFilter],
  );
  const setScene = useCallback(
    (scene: string) => setFilter((prev) => ({ ...prev, scene })),
    [setFilter],
  );

  /** 试听（同时验证音色）。失效音色：立即从本地列表移除，并把已选中的改选到可用音色。 */
  const preview = useCallback(
    async (voiceId: string) => {
      setPreviewNotice(null);
      if (!canPlayPreview()) {
        setPreviewNotice("当前设备暂不支持试听播放（网页端可试听）");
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
        setPreviewNotice(errorMessage(err, "试听失败"));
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
    allVoices,
    loaded,
    loadError,
    total: allVoices.length,
    genderOptions: ORG_AI_VOICE_GENDER_FILTERS,
    scenes,
    countText: loaded
      ? `共 ${allVoices.length} 个可用音色，当前显示 ${voices.length} 个`
      : loadError ?? "音色列表加载中…",
    /** 试听语言 */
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
