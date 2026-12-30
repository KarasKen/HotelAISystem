import { personalSettingsSummary, t, type Session } from "@hotel/client-core";
import { LanguagePanel } from "../../LanguagePicker";
import { AvatarPanel } from "./AvatarPanel";
import { ChangePasswordPanel } from "./ChangePasswordPanel";
import { ContactBindPanel } from "./ContactBindPanel";

export function PersonalSettingsPanel(props: { session: Session; onBack?: () => void }) {
  const summary = personalSettingsSummary(props.session);
  return (
    <>
      <section className="panel">
        {props.onBack ? (
          <button type="button" className="linkish" onClick={props.onBack}>
            {t("← 返回设置")}
          </button>
        ) : null}
        <h2>{summary.title}</h2>
        <p className="muted">{summary.subtitle}</p>
      </section>
      <LanguagePanel />
      <AvatarPanel session={props.session} />
      <ContactBindPanel session={props.session} />
      <ChangePasswordPanel session={props.session} />
    </>
  );
}
