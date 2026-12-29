import type { FormEvent } from "react";
import {
  t,
  useOrgBranchCreate,
  type OrgAiGender,
  type OrgBranchAiKind,
  type OrgBranchCreateRole,
  type Session,
} from "@hotel/client-core";
import { AiAvatarField } from "./AiAvatarField";
import { AiVoicePicker } from "./AiVoicePicker";
import { PasswordPair } from "./PasswordPair";

/** 在分店内生成服务员 / 前台 / AI 账号 */
export function BranchAccountCreate(props: {
  session: Session;
  onChanged?: () => void;
  /** 老板在分店模式下也可建本店下级 */
  allowOwnerBranchCreate?: boolean;
  branchIdOverride?: string | null;
}) {
  const state = useOrgBranchCreate(props.session, {
    allowOwnerBranchCreate: props.allowOwnerBranchCreate,
    branchIdOverride: props.branchIdOverride,
    onChanged: props.onChanged,
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void state.submit();
  }

  return (
    <section className="panel">
      <h2>{state.title}</h2>
      <p className="muted">{state.description}</p>
      <form className="form-grid" onSubmit={onSubmit}>
        {state.showBranchPicker ? (
          <label>
            {t("分店")}
            <select value={state.branchId} onChange={(e) => state.setBranchId(e.target.value)}>
              <option value="">{t("请选择分店")}</option>
              {state.branches.map((branch) => (
                <option key={branch.branch_id} value={branch.branch_id}>
                  {branch.display_name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label>
          {t("账号类型")}
          <select
            value={state.role}
            onChange={(e) => state.setRole(e.target.value as OrgBranchCreateRole)}
          >
            {state.roleOptions.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        {state.showAiOptions ? (
          <label>
            {t("AI 类型")}
            <select
              value={state.aiKind}
              onChange={(e) => state.setAiKind(e.target.value as OrgBranchAiKind)}
            >
              {state.aiKindOptions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label>
          {t("名称")}
          <input value={state.displayName} onChange={(e) => state.setDisplayName(e.target.value)} />
        </label>
        <label>
          {t("登录账号")}
          <input value={state.loginName} onChange={(e) => state.setLoginName(e.target.value)} />
        </label>
        <PasswordPair fields={state.passwordFields} />
        {state.showAiOptions ? (
          <>
            <label>
              {t("年龄（岁）")}
              <input
                type="number"
                min={1}
                max={120}
                value={state.aiProfile.age}
                onChange={(e) => state.setAiProfileField("age", e.target.value)}
              />
            </label>
            <label>
              {t("性别")}
              <select
                value={state.aiProfile.gender}
                onChange={(e) =>
                  state.setAiProfileField("gender", e.target.value as OrgAiGender | "")
                }
              >
                <option value="">{t("请选择性别")}</option>
                {state.genderOptions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("身高（厘米）")}
              <input
                type="number"
                min={50}
                max={250}
                value={state.aiProfile.heightCm}
                onChange={(e) => state.setAiProfileField("heightCm", e.target.value)}
              />
            </label>
            <label>
              {t("性格")}
              <input
                value={state.aiProfile.personality}
                maxLength={200}
                placeholder={t("例如：温柔耐心、爱笑、做事细致")}
                onChange={(e) => state.setAiProfileField("personality", e.target.value)}
              />
            </label>
            {state.showRoomNumber ? (
              <label>
                {t("房间号")}
                <input
                  value={state.aiProfile.roomNumber}
                  maxLength={32}
                  placeholder={t("例如：1208")}
                  onChange={(e) => state.setAiProfileField("roomNumber", e.target.value)}
                />
              </label>
            ) : null}
          </>
        ) : null}
        {state.showAiOptions ? <AiAvatarField avatar={state.avatar} /> : null}
        {state.showAiOptions ? (
          <AiVoicePicker
            picker={state.voicePicker}
            value={state.voiceSpeaker}
            onChange={state.setVoiceSpeaker}
          />
        ) : null}
        <button type="submit" className="primary" disabled={state.busy}>
          {t("生成账号")}
        </button>
      </form>
      {state.message ? <p>{state.message}</p> : null}
      {state.error ? <p className="error">{state.error}</p> : null}
    </section>
  );
}
