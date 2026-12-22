import { useCallback, useEffect, useState } from "react";
import { errorMessage, useApi } from "../../client";
import { useDraftState } from "../../drafts";
import { t } from "../../i18n";
import type { Session } from "../../session";
import { useAiVoicePicker } from "./useAiVoicePicker";
import { usePasswordFields } from "./usePasswordFields";
import { useAiAvatar } from "./useAiAvatar";
import {
  ORG_BRANCH_AI_KIND_OPTIONS,
  ORG_BRANCH_CREATE_ROLE_OPTIONS,
  ORG_AI_GENDER_OPTIONS,
  ORG_DEFAULT_AI_VOICE_SPEAKER_ID,
  ORG_EMPTY_AI_PROFILE,
  orgAiProfileError,
  orgBranchCreateSuccessText,
  orgLocalizedOptions,
  type OrgAiProfileForm,
  type OrgBranchAiKind,
  type OrgBranchCreateRole,
  type OrgBranchOption,
} from "./orgRules";

export type UseOrgBranchCreateOptions = {
  /** 老板在分店模式下也可建本店下级 */
  allowOwnerBranchCreate?: boolean | undefined;
  /** 锁定的目标分店（老板分店模式） */
  branchIdOverride?: string | null | undefined;
  onChanged?: (() => void) | undefined;
};

/** 在分店内生成服务员 / 前台 / AI 账号（酒店经理；老板分店模式亦可） */
export function useOrgBranchCreate(session: Session, options: UseOrgBranchCreateOptions = {}) {
  const api = useApi();
  const onChanged = options.onChanged;

  // 表单草稿：切到别的页面再回来，已填内容还在（只存内存，退出登录清空）
  const draftKey = `org-branch-create:${session.accountId}`;
  const [role, setRole] = useDraftState<OrgBranchCreateRole>(`${draftKey}:role`, "staff");
  const [aiKind, setAiKind] = useDraftState<OrgBranchAiKind>(`${draftKey}:ai-kind`, "room");
  const [displayName, setDisplayName] = useDraftState(`${draftKey}:name`, "");
  const [loginName, setLoginName] = useDraftState(`${draftKey}:login`, "");
  const passwordFields = usePasswordFields(draftKey);
  const [branches, setBranches] = useState<OrgBranchOption[]>([]);
  const [branchId, setBranchId] = useDraftState(
    `${draftKey}:branch`,
    options.branchIdOverride ?? session.branchId ?? "",
  );
  const [voiceSpeaker, setVoiceSpeaker] = useDraftState(
    `${draftKey}:voice`,
    ORG_DEFAULT_AI_VOICE_SPEAKER_ID,
  );
  const [aiProfile, setAiProfile] = useDraftState<OrgAiProfileForm>(
    `${draftKey}:profile`,
    ORG_EMPTY_AI_PROFILE,
  );
  const voicePicker = useAiVoicePicker(draftKey, voiceSpeaker, setVoiceSpeaker);
  const applyAiProfile = useCallback(
    (patch: Partial<OrgAiProfileForm>) => setAiProfile((prev) => ({ ...prev, ...patch })),
    [setAiProfile],
  );
  const avatar = useAiAvatar({
    draftKey,
    kind: aiKind,
    profile: aiProfile,
    applyProfile: applyAiProfile,
  });
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isOwnerBranch =
    session.role === "hotel_owner" && Boolean(options.allowOwnerBranchCreate);
  const lockedBranchId = options.branchIdOverride?.trim() || "";
  const showBranchPicker = isOwnerBranch && !lockedBranchId;

  useEffect(() => {
    if (lockedBranchId) setBranchId(lockedBranchId);
  }, [lockedBranchId]);

  useEffect(() => {
    if (!showBranchPicker) return;
    let cancelled = false;
    api<{ items: Array<{ id: string; display_name: string }> }>("/v1/organization/branches", {
      query: { hotel_id: session.hotelId },
    })
      .then((data) => {
        if (cancelled) return;
        const rows = (data.items ?? []).map((item) => ({
          branch_id: item.id,
          display_name: item.display_name,
        }));
        setBranches(rows);
        setBranchId((prev) => prev || rows[0]?.branch_id || "");
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api, showBranchPicker, session.hotelId, session.accountId]);

  const submit = useCallback(async () => {
    setError(null);
    setMessage(null);
    const targetBranch = isOwnerBranch ? lockedBranchId || branchId : session.branchId;
    if (!targetBranch) {
      setError(t("请先选择分店"));
      return;
    }
    const passwordError = passwordFields.validate();
    if (passwordError) {
      setError(passwordError);
      return;
    }
    if (role === "ai") {
      const profileError = orgAiProfileError(aiProfile, aiKind);
      if (profileError) {
        setError(profileError);
        return;
      }
    }
    setBusy(true);
    try {
      await api("/v1/organization/accounts", {
        method: "POST",
        body: {
          display_name: displayName.trim(),
          login_name: loginName.trim(),
          password: passwordFields.password,
          role,
          hotel_id: session.hotelId,
          branch_id: targetBranch,
          ...(role === "ai"
            ? {
                voice_speaker: voiceSpeaker,
                ai_kind: aiKind,
                age: Number(aiProfile.age),
                gender: aiProfile.gender,
                height_cm: Number(aiProfile.heightCm),
                personality: aiProfile.personality.trim(),
                ...(aiKind === "room" ? { room_number: aiProfile.roomNumber.trim() } : {}),
                ...(avatar.submitAvatarId ? { avatar_id: avatar.submitAvatarId } : {}),
              }
            : {}),
        },
      });
      setDisplayName("");
      setLoginName("");
      passwordFields.clear();
      setAiProfile(ORG_EMPTY_AI_PROFILE);
      avatar.reset();
      setVoiceSpeaker(ORG_DEFAULT_AI_VOICE_SPEAKER_ID);
      setAiKind("room");
      setMessage(orgBranchCreateSuccessText(role, aiKind));
      onChanged?.();
    } catch (err) {
      setError(errorMessage(err, t("创建失败")));
    } finally {
      setBusy(false);
    }
  }, [
    api,
    onChanged,
    isOwnerBranch,
    lockedBranchId,
    branchId,
    session.branchId,
    session.hotelId,
    displayName,
    loginName,
    passwordFields,
    role,
    voiceSpeaker,
    aiKind,
    aiProfile,
    avatar,
  ]);

  const description = isOwnerBranch
    ? lockedBranchId
      ? t("当前分店模式下可生成本店服务员、前台与三类 AI（客房 / 前台接待 / 播报）。")
      : t("请先选择分店，再生成服务员、前台与三类 AI。")
    : t("酒店经理在本店生成服务员、前台与 AI 账号。登录时需要填写酒店 ID。");

  return {
    title: t("生成本店账号"),
    description,
    showBranchPicker,
    branches,
    branchId,
    setBranchId,
    roleOptions: orgLocalizedOptions(ORG_BRANCH_CREATE_ROLE_OPTIONS),
    role,
    setRole,
    showAiOptions: role === "ai",
    aiKindOptions: orgLocalizedOptions(ORG_BRANCH_AI_KIND_OPTIONS),
    aiKind,
    setAiKind,
    voiceSpeaker,
    setVoiceSpeaker,
    voicePicker,
    avatar,
    genderOptions: orgLocalizedOptions(ORG_AI_GENDER_OPTIONS),
    aiProfile,
    /** 客房 AI 才需要房间号 */
    showRoomNumber: role === "ai" && aiKind === "room",
    setAiProfileField: <K extends keyof OrgAiProfileForm>(key: K, value: OrgAiProfileForm[K]) =>
      setAiProfile((prev) => ({ ...prev, [key]: value })),
    displayName,
    setDisplayName,
    loginName,
    setLoginName,
    passwordFields,
    submit,
    busy,
    message,
    error,
  };
}

export type OrgBranchCreateState = ReturnType<typeof useOrgBranchCreate>;
