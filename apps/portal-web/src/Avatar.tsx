/**
 * 统一头像：有图显示图，没图显示文字；`gray` 时两种都置灰（例如客房 AI 未开放住次）。
 * 所有头像位置都走这里，灰显只此一套规则（.avatar-gray）。
 */
export function Avatar(props: {
  url?: string | null;
  text: string;
  /** 配色等附加 class，如 wx-avatar / ai / owner */
  className?: string;
  gray?: boolean;
  title?: string | undefined;
}) {
  const { url, text, className = "", gray = false, title } = props;
  const classes = ["avatar", className, url ? "has-img" : "", gray ? "avatar-gray" : ""]
    .filter(Boolean)
    .join(" ");
  return (
    <span className={classes} title={title}>
      {url ? <img src={url} alt="" draggable={false} /> : text}
    </span>
  );
}
