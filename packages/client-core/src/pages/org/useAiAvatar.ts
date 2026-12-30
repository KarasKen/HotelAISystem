import { useCallback, useEffect, useState } from "react";
import { ApiClientError } from "@hotel/api-client";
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

type AnimJob = {
  kind?: AnimKind;
  status?: "running" | "done" | "failed";
  step?: number;
  total?: number;
  message?: string;
  error?: string;
};

type FetchResponse = {
  avatar_id: string;
  data_url: string;
  has_idle?: boolean;
  has_speaking?: boolean;
  idle_rev?: number;
  speaking_rev?: number;
  anim_job?: AnimJob | null;
};

type AnimResponse = {
  avatar_id: string;
  has_idle: boolean;
  has_speaking: boolean;
  idle_url: string | null;
  speaking_url: string | null;
};

export type AnimKind = "idle" | "speaking";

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
 * 预览 → 可选再生成 Idle / Speaking 循环动画 → 随账号一起保存。
 * 生图要花钱，所以只在用户点按钮时才调用，不会自动触发。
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
  const [idleUrl, setIdleUrl] = useState<string | null>(null);
  const [speakingUrl, setSpeakingUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [animBusy, setAnimBusy] = useState<AnimKind | "all" | null>(null);
  const [animProgress, setAnimProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const applyAnims = useCallback((res: AnimResponse) => {
    setIdleUrl(res.idle_url);
    setSpeakingUrl(res.speaking_url);
  }, []);

  const loadAnims = useCallback(
    async (id: string, flags: { has_idle?: boolean; has_speaking?: boolean }) => {
      const [idle, speaking] = await Promise.all([
        flags.has_idle
          ? api<FetchResponse>(`/v1/organization/ai-avatars/${id}`, { query: { variant: "idle" } })
          : Promise.resolve(null),
        flags.has_speaking
          ? api<FetchResponse>(`/v1/organization/ai-avatars/${id}`, { query: { variant: "speaking" } })
          : Promise.resolve(null),
      ]);
      setIdleUrl(idle?.data_url ?? null);
      setSpeakingUrl(speaking?.data_url ?? null);
    },
    [api],
  );

  // 已有形象（编辑 / 切页回来）：补立绘预览，并取回已生成的动画
  useEffect(() => {
    if (!avatarId) {
      setIdleUrl(null);
      setSpeakingUrl(null);
      return;
    }
    let cancelled = false;
    Promise.all([
      api<FetchResponse>(`/v1/organization/ai-avatars/${avatarId}`),
      previewUrl
        ? Promise.resolve(null)
        : api<FetchResponse>(`/v1/organization/ai-avatars/${avatarId}`, { query: { variant: "icon" } }),
    ])
      .then(async ([portrait, icon]) => {
        if (cancelled) return;
        if (!previewUrl) setPreviewUrl(portrait.data_url);
        if (icon) setIconUrl(icon.data_url);
        await loadAnims(avatarId, portrait);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, avatarId]);

  const generate = useCallback(async () => {
    if (busy || animBusy) return;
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
      setIdleUrl(null);
      setSpeakingUrl(null);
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
  }, [api, busy, animBusy, kind, description, profile, applyProfile, setAvatarId, setPreviewUrl, setIconUrl, setDirty]);

  const readAnimMeta = useCallback(
    async (id: string) =>
      api<FetchResponse>(`/v1/organization/ai-avatars/${id}`, { query: { variant: "meta" } }),
    [api],
  );

  const waitForAnimJob = useCallback(
    async (id: string, animKind: AnimKind, beforeRev: number) => {
      const deadline = Date.now() + 8 * 60_000;
      while (Date.now() < deadline) {
        const meta = await readAnimMeta(id);
        if (meta.anim_job?.message) setAnimProgress(meta.anim_job.message);
        if (meta.anim_job?.status === "failed") {
          throw new Error(meta.anim_job.error || meta.anim_job.message || t("动画生成失败"));
        }
        const rev = animKind === "idle" ? (meta.idle_rev ?? 0) : (meta.speaking_rev ?? 0);
        const ready = animKind === "idle" ? Boolean(meta.has_idle) : Boolean(meta.has_speaking);
        if (ready && rev > beforeRev) {
          await loadAnims(id, meta);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      throw new Error(t("动画还在生成，请稍后再打开这一页查看"));
    },
    [loadAnims, readAnimMeta],
  );

  const generateOneAnim = useCallback(
    async (id: string, animKind: AnimKind) => {
      setAnimBusy(animKind);
      setAnimProgress(
        animKind === "idle" ? t("正在生成待机动画…") : t("正在生成说话动画…"),
      );
      const before = await readAnimMeta(id).catch(() => null);
      const beforeRev = animKind === "idle" ? (before?.idle_rev ?? 0) : (before?.speaking_rev ?? 0);
      let stopPoll = false;
      const poll = (async () => {
        while (!stopPoll) {
          try {
            const meta = await readAnimMeta(id);
            if (meta.anim_job?.message) setAnimProgress(meta.anim_job.message);
          } catch {
            /* 进度轮询失败不影响正在进行的生成 */
          }
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      })();
      try {
        const res = await api<AnimResponse>(`/v1/organization/ai-avatars/${id}/animations`, {
          method: "POST",
          body: { kind: animKind },
        });
        applyAnims(res);
        return res;
      } catch (err) {
        const status = err instanceof ApiClientError ? err.status : 0;
        const recoverable = status === 0 || status === 409 || status === 499 || status >= 500;
        if (!recoverable) throw err;
        // 手机端长请求容易被中途掐断，服务端其实还在做。改为等到这一段动画写上。
        await waitForAnimJob(id, animKind, beforeRev);
        return null;
      } finally {
        stopPoll = true;
        await poll.catch(() => undefined);
      }
    },
    [api, applyAnims, readAnimMeta, waitForAnimJob],
  );

  /** 先 Idle 眨眼，再 Speaking 动嘴。已有的也会重做。 */
  const generateAnims = useCallback(async () => {
    if (!avatarId || busy || animBusy) return;
    setError(null);
    setNotice(null);
    setAnimBusy("all");
    try {
      await generateOneAnim(avatarId, "idle");
      await generateOneAnim(avatarId, "speaking");
      setDirty(true);
      setNotice(t("动画已生成，保存账号后对客生效。没有动画时仍只显示立绘。"));
    } catch (err) {
      setError(errorMessage(err, t("动画生成失败")));
    } finally {
      setAnimBusy(null);
      setAnimProgress(null);
    }
  }, [avatarId, busy, animBusy, generateOneAnim, setDirty]);

  const refreshAnim = useCallback(
    async (animKind: AnimKind) => {
      if (!avatarId || busy || animBusy) return;
      setError(null);
      setNotice(null);
      try {
        await generateOneAnim(avatarId, animKind);
        setDirty(true);
        setNotice(
          animKind === "idle" ? t("待机动画已重新生成。") : t("说话动画已重新生成。"),
        );
      } catch (err) {
        setError(errorMessage(err, t("动画生成失败")));
      } finally {
        setAnimBusy(null);
        setAnimProgress(null);
      }
    },
    [avatarId, busy, animBusy, generateOneAnim, setDirty],
  );

  const clearAnims = useCallback(
    async (animKind?: AnimKind) => {
      if (!avatarId || busy || animBusy) return;
      setError(null);
      setNotice(null);
      try {
        const res = await api<AnimResponse>(`/v1/organization/ai-avatars/${avatarId}/animations/clear`, {
          method: "POST",
          body: animKind ? { kind: animKind } : {},
        });
        applyAnims(res);
        setDirty(true);
        setNotice(animKind ? t("这段动画已删除。") : t("动画已删除，对客将只显示立绘。"));
      } catch (err) {
        setError(errorMessage(err, t("删除动画失败")));
      }
    },
    [api, avatarId, busy, animBusy, applyAnims, setDirty],
  );

  const clear = useCallback(() => {
    setAvatarId(null);
    setPreviewUrl(null);
    setIconUrl(null);
    setIdleUrl(null);
    setSpeakingUrl(null);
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
    setIdleUrl(null);
    setSpeakingUrl(null);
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
    idleUrl,
    speakingUrl,
    busy,
    animBusy,
    animProgress,
    error,
    notice,
    generate,
    generateAnims,
    refreshAnim,
    clearAnims,
    clear,
    hasAvatar: Boolean(avatarId),
    hasIdle: Boolean(idleUrl),
    hasSpeaking: Boolean(speakingUrl),
    hasAnims: Boolean(idleUrl || speakingUrl),
    /**
     * 提交时带的 avatar_id：
     * - 没动过 → undefined（不改）；动过且有图 → id；动过且清掉 → ""（服务端当作清除）
     */
    submitAvatarId: dirty ? (avatarId ?? "") : undefined,
  };
}

export type AiAvatarState = ReturnType<typeof useAiAvatar>;
