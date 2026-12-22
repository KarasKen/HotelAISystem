import type { FormEvent } from "react";
import {
  t,
  useOrgAiEditor,
  type OrgAiGender,
  type OrgManagedAccount,
} from "@hotel/client-core";
import { AiAvatarField } from "./AiAvatarField";
import { AiVoicePicker } from "./AiVoicePicker";

/** 编辑已有 AI 账号：名称 / 音色 / 年龄 / 性别 / 身高 / 性格 / 房间号 */
export function AiAccountEditor(props: {
  account: OrgManagedAccount;
  onSaved: (message: string) => void;
  onClose: () => void;
}) {
  const state = useOrgAiEditor(props.account, { onSaved: props.onSaved, onClose: props.onClose });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void state.save();
  }

  return (
    <form className="form-grid ai-editor" onSubmit={onSubmit}>
      <strong>{state.title}</strong>
      <p className="muted">{t("AI 类型：{kind}（创建后不可修改）", { kind: state.kindLabel })}</p>
      <label>
        {t("名称")}
        <input value={state.displayName} onChange={(e) => state.setDisplayName(e.target.value)} />
      </label>
      <label>
        {t("年龄（岁）")}
        <input
          type="number"
          min={1}
          max={120}
          value={state.profile.age}
          onChange={(e) => state.setProfileField("age", e.target.value)}
        />
      </label>
      <label>
        {t("性别")}
        <select
          value={state.profile.gender}
          onChange={(e) => state.setProfileField("gender", e.target.value as OrgAiGender | "")}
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
          value={state.profile.heightCm}
          onChange={(e) => state.setProfileField("heightCm", e.target.value)}
        />
      </label>
      <label>
        {t("性格")}
        <input
          value={state.profile.personality}
          maxLength={200}
          onChange={(e) => state.setProfileField("personality", e.target.value)}
        />
      </label>
      {state.showRoomNumber ? (
        <label>
          {t("房间号")}
          <input
            value={state.profile.roomNumber}
            maxLength={32}
            onChange={(e) => state.setProfileField("roomNumber", e.target.value)}
          />
        </label>
      ) : null}
      <AiAvatarField avatar={state.avatar} />
      <AiVoicePicker
        picker={state.voicePicker}
        value={state.voiceSpeaker}
        onChange={state.setVoiceSpeaker}
      />
      {state.error ? <p className="error">{state.error}</p> : null}
      <div className="action-strip">
        <button type="submit" className="primary" disabled={state.busy}>
          {t("保存")}
        </button>
        <button type="button" className="action-chip" disabled={state.busy} onClick={state.cancel}>
          {t("取消")}
        </button>
      </div>
    </form>
  );
}
