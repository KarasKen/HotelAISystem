import { useEffect, useState } from "react";
import { createBrowserUi, t, type PlatformUi } from "@hotel/client-core";

/**
 * 网页端弹窗：确认/普通输入仍用浏览器原生框；
 * 密码单独做成遮罩输入，避免退出时把登录密码露在明文 prompt 里。
 */
type PasswordRequest = {
  message: string;
  resolve: (value: string | null) => void;
};

const queue: PasswordRequest[] = [];
let showNext: (() => void) | null = null;

function enqueue(request: PasswordRequest) {
  queue.push(request);
  showNext?.();
}

const browserUi = createBrowserUi();

export const portalUi: PlatformUi = {
  ...browserUi,
  promptPassword: (message) =>
    new Promise<string | null>((resolve) => {
      enqueue({ message, resolve });
    }),
};

/** 放在应用根部，渲染密码输入框 */
export function DialogHost() {
  const [current, setCurrent] = useState<PasswordRequest | null>(null);
  const [draft, setDraft] = useState("");

  useEffect(() => {
    showNext = () => {
      setCurrent((active) => {
        if (active) return active;
        const next = queue.shift() ?? null;
        if (next) setDraft("");
        return next;
      });
    };
    showNext();
    return () => {
      showNext = null;
    };
  }, []);

  function close(value: string | null) {
    if (!current) return;
    current.resolve(value);
    setCurrent(null);
    setTimeout(() => showNext?.(), 0);
  }

  if (!current) return null;
  return (
    <div className="pwd-dialog-backdrop" role="presentation" onClick={() => close(null)}>
      <form
        className="pwd-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pwd-dialog-title"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          close(draft);
        }}
      >
        <h2 id="pwd-dialog-title">{t("请输入")}</h2>
        <p>{current.message}</p>
        <input
          type="password"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          autoComplete="current-password"
          autoFocus
        />
        <div className="pwd-dialog-actions">
          <button type="button" className="ghost" onClick={() => close(null)}>
            {t("取消")}
          </button>
          <button type="submit" className="primary">
            {t("确定")}
          </button>
        </div>
      </form>
    </div>
  );
}
