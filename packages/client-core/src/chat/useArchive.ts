import { useCallback, useState } from "react";
import { errorMessage, useApi, usePlatform } from "../client";
import { t, tk } from "../i18n";
import type { Session } from "../session";
import type { ChatRecycleChat, ChatTask } from "./types";

/** 归档查询的分店范围：选了区域用区域；老板默认全店；其余角色用自己的分店 */
export function archiveBranchId(session: Session, activeRegion = "all"): string | undefined {
  if (activeRegion !== "all") return activeRegion;
  if (session.role === "hotel_owner") return undefined;
  return session.branchId ?? undefined;
}

export const PURGE_COMPLETED_CONFIRM = tk("确认清除当前可见范围内的已完成内容库？此操作不可恢复。");

/**
 * 归档（回收站 / 已完成内容库）取数与清除，全端只此一份：
 * 任务看板的「已完成库/回收站」筛选与设置菜单里的归档子页共用。
 * 读取失败不抛出，写入 error；清除前经 platform.ui.confirm 确认。
 */
export function useArchive(session: Session, activeRegion = "all") {
  const api = useApi();
  const { ui } = usePlatform();
  const [recycleChats, setRecycleChats] = useState<ChatRecycleChat[]>([]);
  const [recycleTasks, setRecycleTasks] = useState<ChatTask[]>([]);
  const [completedTasks, setCompletedTasks] = useState<ChatTask[]>([]);
  const [canPurge, setCanPurge] = useState(false);
  const [loading, setLoading] = useState(false);
  const [purging, setPurging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scope = { hotel_id: session.hotelId, branch_id: archiveBranchId(session, activeRegion) };

  const fetchRecycle = useCallback(async () => {
    const data = await api<{ conversations?: ChatRecycleChat[]; tasks?: ChatTask[] }>(
      "/v1/archive/recycle-bin",
      { query: { hotel_id: session.hotelId, branch_id: archiveBranchId(session, activeRegion) } },
    );
    setRecycleChats(data.conversations ?? []);
    setRecycleTasks(data.tasks ?? []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, session.hotelId, session.role, session.branchId, activeRegion]);

  const fetchCompleted = useCallback(async () => {
    const data = await api<{ items?: ChatTask[]; can_purge?: boolean }>("/v1/archive/completed", {
      query: { hotel_id: session.hotelId, branch_id: archiveBranchId(session, activeRegion) },
    });
    setCompletedTasks(data.items ?? []);
    setCanPurge(Boolean(data.can_purge));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, session.hotelId, session.role, session.branchId, activeRegion]);

  const guarded = useCallback(async (loader: () => Promise<void>) => {
    setError(null);
    setLoading(true);
    try {
      await loader();
    } catch (err) {
      setError(errorMessage(err, t("加载失败")));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadRecycle = useCallback(() => guarded(fetchRecycle), [guarded, fetchRecycle]);
  const loadCompleted = useCallback(() => guarded(fetchCompleted), [guarded, fetchCompleted]);

  /** 清除当前范围内的已完成库（二次确认后 DELETE，再重新拉取） */
  const purgeCompleted = useCallback(async () => {
    const ok = await ui.confirm(t(PURGE_COMPLETED_CONFIRM));
    if (!ok) return;
    setError(null);
    setPurging(true);
    try {
      await api("/v1/archive/completed", { method: "DELETE", body: scope });
      await fetchCompleted();
    } catch (err) {
      setError(errorMessage(err, t("清除失败")));
    } finally {
      setPurging(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, ui, fetchCompleted, session.hotelId, session.role, session.branchId, activeRegion]);

  return {
    recycleChats,
    recycleTasks,
    completedTasks,
    canPurge,
    loading,
    purging,
    error,
    loadRecycle,
    loadCompleted,
    purgeCompleted,
  };
}
