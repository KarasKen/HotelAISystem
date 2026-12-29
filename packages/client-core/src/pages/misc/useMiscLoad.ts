import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage, useApi, type ApiFn } from "../../client";
import { t } from "../../i18n";

export type MiscLoadState<T> = {
  data: T | null;
  error: string | null;
  loading: boolean;
  /** 重新取数（不会清空旧数据） */
  reload: () => void;
};

/**
 * 杂项页面通用取数：deps 变化时重新加载；组件卸载/依赖变化后丢弃过期结果。
 * loader 通过 ref 取最新闭包，调用方只需把「应触发重载的值」放进 deps。
 */
export function useMiscLoad<T>(
  loader: (api: ApiFn) => Promise<T>,
  deps: ReadonlyArray<unknown>,
): MiscLoadState<T> {
  const api = useApi();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loaderRef
      .current(api)
      .then((value) => {
        if (!cancelled) {
          setData(value);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err, t("加载失败")));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // 调用方通过 deps 声明哪些值变化时需要重新加载
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, tick, ...deps]);

  const reload = useCallback(() => setTick((n) => n + 1), []);

  return { data, error, loading, reload };
}
