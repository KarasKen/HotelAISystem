import { useCallback, useEffect, useState } from "react";
import { errorMessage, useApi } from "../client";
import { t } from "../i18n";
import type { Session } from "../session";
import { primeAvatarIcon } from "./avatarIcons";

type MyAvatar = { avatar_id: string | null; data_url: string | null };

/** 平台账号（系统管理员 / 运营）不属于某家酒店，不支持头像 */
export function canHaveOwnAvatar(session: Session): boolean {
  return session.role !== "system_admin" && session.role !== "ops_admin" && session.role !== "ai";
}

/**
 * 个人头像：读取 / 上传 / 删除。上传的图片由调用方先压缩成 dataURL（≤512px），服务端裁成方形小图。
 */
export function useMyAvatar(session: Session) {
  const api = useApi();
  const supported = canHaveOwnAvatar(session);
  const [avatarId, setAvatarId] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = useCallback((res: MyAvatar) => {
    setAvatarId(res.avatar_id);
    setUrl(res.data_url);
    if (res.avatar_id && res.data_url) primeAvatarIcon(res.avatar_id, res.data_url);
  }, []);

  useEffect(() => {
    if (!supported) return;
    let cancelled = false;
    api<MyAvatar>("/v1/account/avatar")
      .then((res) => {
        if (!cancelled) apply(res);
      })
      .catch(() => {
        /* 读不到就显示文字头像 */
      });
    return () => {
      cancelled = true;
    };
  }, [api, apply, supported, session.accountId]);

  const upload = useCallback(
    async (dataUrl: string) => {
      setBusy(true);
      setError(null);
      try {
        apply(await api<MyAvatar>("/v1/account/avatar", { method: "POST", body: { data_url: dataUrl } }));
      } catch (err) {
        setError(errorMessage(err, t("头像上传失败")));
      } finally {
        setBusy(false);
      }
    },
    [api, apply],
  );

  const clear = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      apply(await api<MyAvatar>("/v1/account/avatar/clear", { method: "POST", body: {} }));
    } catch (err) {
      setError(errorMessage(err, t("删除头像失败")));
    } finally {
      setBusy(false);
    }
  }, [api, apply]);

  return { supported, avatarId, url, busy, error, upload, clear };
}

export type MyAvatarState = ReturnType<typeof useMyAvatar>;
