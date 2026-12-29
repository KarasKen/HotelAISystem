import { t } from "@hotel/client-core";

/**
 * 统一头像：有图显示图，没图显示文字；`gray` 时两种都置灰（例如客房 AI 未开放住次）。
 * 所有头像位置都走这里，灰显只此一套规则（.avatar-gray）。
 * 不在线时在角上加小标记；在线保持原样。
 */
export function Avatar(props: {
  url?: string | null;
  text: string;
  /** 配色等附加 class，如 wx-avatar / ai / owner */
  className?: string;
  gray?: boolean;
  title?: string | undefined;
  /** 对端不在线。在线不要传，界面与现在相同。 */
  offline?: boolean;
}) {
  const { url, text, className = "", gray = false, title, offline = false } = props;
  const classes = ["avatar", url ? "has-img" : "", gray ? "avatar-gray" : ""].filter(Boolean).join(" ");
  const slot = ["avatar-slot", className].filter(Boolean).join(" ");
  return (
    <span className={slot} title={offline ? t("不在线") : title}>
      <span className={classes}>{url ? <img src={url} alt="" draggable={false} /> : text}</span>
      {offline ? <span className="avatar-offline" aria-label={t("不在线")} /> : null}
    </span>
  );
}
