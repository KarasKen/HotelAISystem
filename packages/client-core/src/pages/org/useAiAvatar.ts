import { useCallback, useEffect, useState } from "react";
import { errorMessage, useApi } from "../../client";
import { useDraftState } from "../../drafts";
import { t } from "../../i18n";
import type { OrgAiGender, OrgAiProfileForm, OrgBranchAiKind } from "./orgRules";

type GenerateResponse = {
  avatar_id: string;
  data_url: string;
  icon_url: string | null;
  profile: { age: number; gender: OrgAiGender; height_cm: number; personality: string };
  filled: Array<"age" | "gender" | "height_cm" | "personality">;
};

type FetchResponse = { avatar_id: string; data_url: string };

export type UseAiAvatarOptions = {
  /** 草稿 key（创建 / 编辑各用各的） */
  draftKey: string;
  kind: OrgBranchAiKind;
  /** 当前表单里的人设（用户没填的项会被服务端补全） */
  profile: OrgAiProfileForm;
  /** 把服务端替用户补全的项回填进表单 */
  applyProfile: (patch: Partial<OrgAiProfileForm>) => void;
  /** 编辑时：这个 AI 已有的形象 */
  initialAvatarId?: string | null | undefined;
};

/**
 * AI 形象：用户描述 → 点「生成形象」→ 服务端补全缺项（不含房间号）并调用生图模型 →
 * 预览 → 随账号一起保存。生图要花钱，所以只在用户点按钮时才调用，不会自动触发。
 */
export function useAiAvatar(options: UseAiAvatarOptions) {
  const api = useApi();
  const { draftKey, kind, profile, applyProfile, initialAvatarId } = options;

  const [description, setDescription] = useDraftState(`${draftKey}:avatar-desc`, "");
  const [avatarId, setAvatarId] = useDraftState<string | null>(
    `${draftKey}:avatar-id`,
    initialAvatarId ?? null,
  );
  const [previewUrl, setPreviewUrl] = useDraftState<string | null>(`${draftKey}:avatar-img`, null);
  const [iconUrl, setIconUrl] = useDraftState<string | null>(`${draftKey}:avatar-icon`, null);
  /** 本次编辑里用户动过形象（生成 / 清除）；没动过就不提交，保持原样 */
  const [dirty, setDirty] = useDraftState(`${draftKey}:avatar-dirty`, false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // 已有形象（编辑 / 切页回来）但还没有预览图：取回来显示
  useEffect(() => {
    if (!avatarId || previewUrl) return;
    let cancelled = false;
    Promise.all([
      api<FetchResponse>(`/v1/organization/ai-avatars/${avatarId}`),
      api<FetchResponse>(`/v1/organization/ai-avatars/${avatarId}`, { query: { variant: "icon" } }),
    ])
      .then(([portrait, icon]) => {
        if (cancelled) return;
        setPreviewUrl(portrait.data_url);
        setIconUrl(icon.data_url);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, avatarId, previewUrl]);

  const generate = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api<GenerateResponse>("/v1/organization/ai-avatars/generate", {
        method: "POST",
        body: {
          ai_kind: kind,
          description: description.trim(),
          age: profile.age.trim() || null,
          gender: profile.gender || null,
          height_cm: profile.heightCm.trim() || null,
          personality: profile.personality.trim() || null,
          // 房间号不参与形象生成，也不会被自动生成
        },
      });
      setAvatarId(res.avatar_id);
      setPreviewUrl(res.data_url);
      setIconUrl(res.icon_url);
      setDirty(true);
      // 只回填用户没填的项，已填的不动
      const patch: Partial<OrgAiProfileForm> = {};
      if (res.filled.includes("age")) patch.age = String(res.profile.age);
      if (res.filled.includes("gender")) patch.gender = res.profile.gender;
      if (res.filled.includes("height_cm")) patch.heightCm = String(res.profile.height_cm);
      if (res.filled.includes("personality")) patch.personality = res.profile.personality;
      if (res.filled.length > 0) applyProfile(patch);
      setNotice(
        res.filled.length > 0
          ? t("形象已生成；没填的人设项已按描述自动补上，可以直接修改。别忘了保存账号。")
          : t("形象已生成，保存账号后生效。"),
      );
    } catch (err) {
      setError(errorMessage(err, t("形象生成失败")));
    } finally {
      setBusy(false);
    }
  }, [api, busy, kind, description, profile, applyProfile, setAvatarId, setPreviewUrl, setIconUrl, setDirty]);

  const clear = useCallback(() => {
    setAvatarId(null);
    setPreviewUrl(null);
    setIconUrl(null);
    setDirty(true);
    setError(null);
    setNotice(null);
  }, [setAvatarId, setPreviewUrl, setIconUrl, setDirty]);

  /** 创建成功后清空（编辑保存时整组草稿由外层 clearDrafts 清掉） */
  const reset = useCallback(() => {
    setDescription("");
    setAvatarId(null);
    setPreviewUrl(null);
    setIconUrl(null);
    setDirty(false);
    setError(null);
    setNotice(null);
  }, [setDescription, setAvatarId, setPreviewUrl, setIconUrl, setDirty]);

  return {
    reset,
    description,
    setDescription,
    avatarId,
    previewUrl,
    /** 方形头像（从立绘裁出，用于聊天头像位） */
    iconUrl,
    busy,
    error,
    notice,
    generate,
    clear,
    hasAvatar: Boolean(avatarId),
    /**
     * 提交时带的 avatar_id：
     * - 没动过 → undefined（不改）；动过且有图 → id；动过且清掉 → ""（服务端当作清除）
     */
    submitAvatarId: dirty ? (avatarId ?? "") : undefined,
  };
}

export type AiAvatarState = ReturnType<typeof useAiAvatar>;
