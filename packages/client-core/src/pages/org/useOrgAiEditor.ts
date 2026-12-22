import { useCallback, useState } from "react";
import { errorMessage, useApi } from "../../client";
import { clearDrafts, useDraftState } from "../../drafts";
import { t } from "../../i18n";
import {
  ORG_AI_GENDER_OPTIONS,
  ORG_BRANCH_AI_KIND_OPTIONS,
  ORG_DEFAULT_AI_VOICE_SPEAKER_ID,
  orgAiProfileError,
  orgAiProfileFormFromAi,
  orgLocalizedOptions,
  type OrgAiProfileForm,
  type OrgBranchAiKind,
  type OrgManagedAccount,
} from "./orgRules";
import { useAiVoicePicker } from "./useAiVoicePicker";
import { useAiAvatar } from "./useAiAvatar";

export type UseOrgAiEditorOptions = {
  /** 保存成功（外层负责刷新列表、收起编辑器、提示文案） */
  onSaved: (message: string) => void;
  /** 取消 / 关闭 */
  onClose: () => void;
};

/**
 * 编辑一个已存在的 AI 账号：名称 / 音色 / 年龄 / 性别 / 身高 / 性格 / 房间号（客房 AI）。
 * AI 类型创建后不可改。表单有草稿缓存：切页再回来，改了一半的内容还在。
 */
export function useOrgAiEditor(account: OrgManagedAccount, options: UseOrgAiEditorOptions) {
  const api = useApi();
  const { onSaved, onClose } = options;
  const ai = account.ai ?? null;
  const kind = (ai?.kind ?? "room") as OrgBranchAiKind;

  const draftKey = `org-ai-edit:${account.id}`;
  const [displayName, setDisplayName] = useDraftState(`${draftKey}:name`, account.display_name);
  const [voiceSpeaker, setVoiceSpeaker] = useDraftState(
    `${draftKey}:voice`,
    ai?.voice_speaker || ORG_DEFAULT_AI_VOICE_SPEAKER_ID,
  );
  const [profile, setProfile] = useDraftState<OrgAiProfileForm>(
    `${draftKey}:profile`,
    orgAiProfileFormFromAi(ai),
  );
  const voicePicker = useAiVoicePicker(draftKey, voiceSpeaker, setVoiceSpeaker);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setProfileField = useCallback(
    <K extends keyof OrgAiProfileForm>(key: K, value: OrgAiProfileForm[K]) =>
      setProfile((prev) => ({ ...prev, [key]: value })),
    [setProfile],
  );

  const applyProfile = useCallback(
    (patch: Partial<OrgAiProfileForm>) => setProfile((prev) => ({ ...prev, ...patch })),
    [setProfile],
  );
  const avatar = useAiAvatar({
    draftKey,
    kind,
    profile,
    applyProfile,
    initialAvatarId: ai?.avatar_id ?? null,
  });

  const save = useCallback(async () => {
    setError(null);
    if (!displayName.trim()) {
      setError(t("请填写名称"));
      return;
    }
    const profileError = orgAiProfileError(profile, kind);
    if (profileError) {
      setError(profileError);
      return;
    }
    setBusy(true);
    try {
      await api(`/v1/organization/accounts/${account.id}/ai-profile`, {
        method: "POST",
        body: {
          display_name: displayName.trim(),
          voice_speaker: voiceSpeaker,
          age: Number(profile.age),
          gender: profile.gender,
          height_cm: Number(profile.heightCm),
          personality: profile.personality.trim(),
          ...(kind === "room" ? { room_number: profile.roomNumber.trim() } : {}),
          // undefined = 没动形象，不改；"" = 清除；id = 换成新形象
          ...(avatar.submitAvatarId !== undefined ? { avatar_id: avatar.submitAvatarId } : {}),
        },
      });
      clearDrafts(draftKey);
      onSaved(t("已保存 {name} 的配置", { name: displayName.trim() }));
    } catch (err) {
      setError(errorMessage(err, t("保存失败")));
    } finally {
      setBusy(false);
    }
  }, [api, account.id, displayName, voiceSpeaker, profile, kind, draftKey, onSaved, avatar.submitAvatarId]);

  /** 取消：丢弃草稿 */
  const cancel = useCallback(() => {
    clearDrafts(draftKey);
    onClose();
  }, [draftKey, onClose]);

  const kindOption = ORG_BRANCH_AI_KIND_OPTIONS.find((item) => item.id === kind);

  return {
    title: t("编辑 AI · {name}", { name: account.display_name }),
    kind,
    kindLabel: kindOption ? t(kindOption.label) : "AI",
    showRoomNumber: kind === "room",
    displayName,
    setDisplayName,
    voiceSpeaker,
    setVoiceSpeaker,
    voicePicker,
    avatar,
    genderOptions: orgLocalizedOptions(ORG_AI_GENDER_OPTIONS),
    profile,
    setProfileField,
    save,
    cancel,
    busy,
    error,
  };
}

export type OrgAiEditorState = ReturnType<typeof useOrgAiEditor>;
