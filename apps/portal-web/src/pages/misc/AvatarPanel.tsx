import { useState } from "react";
import {
  avatarText,
  errorMessage,
  pickImageAsDataUrl,
  t,
  useMyAvatar,
  type Session,
} from "@hotel/client-core";
import { Avatar } from "../../Avatar";

/** 个人设置：上传 / 更换 / 删除自己的头像（和微信一样）。系统管理员等平台账号不显示 */
export function AvatarPanel(props: { session: Session }) {
  const my = useMyAvatar(props.session);
  const [pickError, setPickError] = useState<string | null>(null);
  if (!my.supported) return null;

  async function choose() {
    setPickError(null);
    try {
      const dataUrl = await pickImageAsDataUrl(512);
      if (dataUrl) await my.upload(dataUrl);
    } catch (err) {
      setPickError(errorMessage(err, t("选择图片失败")));
    }
  }

  const error = pickError ?? my.error;
  return (
    <section className="panel">
      <h2>{t("我的头像")}</h2>
      <p className="muted">{t("同事在聊天和通讯录里会看到这张头像。没有头像时显示姓名首字。")}</p>
      <div className="avatar-edit">
        <Avatar className="avatar-large" url={my.url} text={avatarText(props.session.displayName)} />
        <div className="chip-row">
          <button type="button" className="action-chip" disabled={my.busy} onClick={() => void choose()}>
            {my.busy ? t("处理中…") : my.url ? t("更换头像") : t("上传头像")}
          </button>
          {my.url ? (
            <button type="button" className="action-chip danger" disabled={my.busy} onClick={() => void my.clear()}>
              {t("删除头像")}
            </button>
          ) : null}
        </div>
      </div>
      {error ? <p className="error">{error}</p> : null}
    </section>
  );
}
