import { personalSettingsSummary, type Session } from "@hotel/client-core";
import { AvatarPanel } from "./AvatarPanel";
import { ChangePasswordPanel } from "./ChangePasswordPanel";

export function PersonalSettingsPanel(props: { session: Session; onBack?: () => void }) {
  const summary = personalSettingsSummary(props.session);
  return (
    <>
      <section className="panel">
        {props.onBack ? (
          <button type="button" className="linkish" onClick={props.onBack}>
            ← 返回设置
          </button>
        ) : null}
        <h2>{summary.title}</h2>
        <p className="muted">{summary.subtitle}</p>
      </section>
      <AvatarPanel session={props.session} />
      <ChangePasswordPanel session={props.session} />
    </>
  );
}
