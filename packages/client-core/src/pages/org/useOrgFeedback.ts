import { useCallback, useState } from "react";
import { errorMessage } from "../../client";

/** 组织页各面板共用的「忙碌 / 成功提示 / 错误提示」状态与一次性操作包装 */
export function useOrgFeedback() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** 执行一次写操作：开始时清空提示；成功返回的字符串作为 message；失败写 error（兜底文案 failText） */
  const run = useCallback(async (action: () => Promise<string | void>, failText: string) => {
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const done = await action();
      if (typeof done === "string") setMessage(done);
    } catch (err) {
      setError(errorMessage(err, failText));
    } finally {
      setBusy(false);
    }
  }, []);

  const clear = useCallback(() => {
    setMessage(null);
    setError(null);
  }, []);

  return { busy, message, error, setMessage, setError, run, clear };
}
