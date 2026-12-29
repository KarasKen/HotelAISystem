import { useCallback, useMemo, useState } from "react";
import { errorMessage, useApi } from "../client";
import { t } from "../i18n";
import { OPEN_TASK_STATUS, canActOnTasks } from "../labels";
import type { Session } from "../session";
import {
  RECYCLE_HINT,
  TASK_FILTERS,
  TASK_PAGE_SIZE,
  badgeLabel,
  clampPage,
  completedLibraryHint,
  recycleChatView,
  taskRowView,
} from "./helpers";
import type { ChatRecycleChatView, ChatTask, ChatTaskFilter, ChatTaskPagerView, ChatTaskRowView } from "./types";
import { archiveBranchId, useArchive } from "./useArchive";

export type UseChatTasksParams = {
  session: Session;
  region: string;
  setError: (message: string | null) => void;
};

/** 任务看板：进行中任务、筛选（含已完成库/回收站，取数走 useArchive）、分页、任务动作 */
export function useChatTasks(params: UseChatTasksParams) {
  const { session, region, setError } = params;
  const api = useApi();
  const archive = useArchive(session, region);
  const { loadCompleted, loadRecycle } = archive;

  const [tasks, setTasks] = useState<ChatTask[]>([]);
  const [taskFilter, setTaskFilterState] = useState<ChatTaskFilter>("all");
  const [taskPage, setTaskPage] = useState(1);
  const [taskPageInput, setTaskPageInput] = useState("1");
  /** 第一次取回之前为 true，界面显示「加载中」而不是「没有任务」 */
  const [tasksLoading, setTasksLoading] = useState(true);

  const loadTasks = useCallback(
    async (activeRegion: string = region) => {
      try {
        const data = await api<{ items: ChatTask[] }>("/v1/tasks", {
          query: { hotel_id: session.hotelId, branch_id: archiveBranchId(session, activeRegion) },
        });
        setTasks(data.items ?? []);
      } finally {
        setTasksLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, region, session.hotelId, session.role, session.branchId],
  );

  const resetPage = useCallback(() => {
    setTaskPage(1);
    setTaskPageInput("1");
  }, []);

  const selectTaskFilter = useCallback(
    (next: ChatTaskFilter) => {
      setTaskFilterState(next);
      resetPage();
      if (next === "completed_library") void loadCompleted();
      if (next === "recycle") void loadRecycle();
    },
    [loadCompleted, loadRecycle, resetPage],
  );

  /** 接单/完成等任务动作（带 expected_version 乐观锁） */
  const act = useCallback(
    async (task: ChatTask, action: string) => {
      try {
        await api(`/v1/tasks/${task.id}/actions`, {
          method: "POST",
          body: { action, expected_version: task.version },
        });
        await loadTasks();
      } catch (err) {
        setError(errorMessage(err, t("操作失败")));
      }
    },
    [api, loadTasks, setError],
  );

  // ---------- 派生 ----------

  const canAct = canActOnTasks(session.role);
  const archiveReadOnly = taskFilter === "completed_library" || taskFilter === "recycle";

  const inRegion = useCallback(
    (task: ChatTask) => !(region !== "all" && task.branch_id && task.branch_id !== region),
    [region],
  );

  const { completedTasks, recycleTasks, recycleChats, canPurge } = archive;

  const visibleTasks = useMemo(() => {
    const source =
      taskFilter === "completed_library" ? completedTasks : taskFilter === "recycle" ? recycleTasks : tasks;
    return source.filter((task) => {
      if (!inRegion(task)) return false;
      if (archiveReadOnly) return true;
      return taskFilter === "all" || task.status === taskFilter;
    });
  }, [taskFilter, completedTasks, recycleTasks, tasks, inRegion, archiveReadOnly]);

  const pageCount = Math.max(1, Math.ceil(visibleTasks.length / TASK_PAGE_SIZE));
  const safePage = Math.min(Math.max(1, taskPage), pageCount);

  const pagedTasks = useMemo<ChatTaskRowView[]>(
    () =>
      visibleTasks
        .slice((safePage - 1) * TASK_PAGE_SIZE, safePage * TASK_PAGE_SIZE)
        .map((task) => taskRowView(task, !archiveReadOnly && canAct)),
    [visibleTasks, safePage, archiveReadOnly, canAct],
  );

  const goto = useCallback(
    (raw?: number | string) => {
      const next = clampPage(raw ?? taskPageInput, pageCount);
      if (next === null) return;
      setTaskPage(next);
      setTaskPageInput(String(next));
    },
    [pageCount, taskPageInput],
  );

  const pager: ChatTaskPagerView = {
    page: safePage,
    pageCount,
    total: visibleTasks.length,
    input: taskPageInput,
    setInput: setTaskPageInput,
    canPrev: safePage > 1,
    canNext: safePage < pageCount,
    prev: () => goto(safePage - 1),
    next: () => goto(safePage + 1),
    goto,
    summaryText: t("第 {page} / {pageCount} 页 · 共 {total} 条", {
      page: safePage,
      pageCount,
      total: visibleTasks.length,
    }),
  };

  const openTaskCount = useMemo(
    () => tasks.filter((task) => inRegion(task) && OPEN_TASK_STATUS.has(task.status)).length,
    [tasks, inRegion],
  );

  const recycleChatRows = useMemo<ChatRecycleChatView[]>(() => recycleChats.map(recycleChatView), [recycleChats]);

  const filterHint =
    taskFilter === "recycle"
      ? t(RECYCLE_HINT)
      : taskFilter === "completed_library"
        ? completedLibraryHint(session.role, canPurge)
        : "";

  return {
    loadTasks,
    resetPage,
    act,
    taskFilter,
    taskFilters: TASK_FILTERS.map((item) => ({ value: item.value, label: t(item.label) })),
    selectTaskFilter,
    archiveReadOnly,
    filterHint,
    pagedTasks,
    visibleTaskCount: visibleTasks.length,
    tasksLoading,
    pager,
    openTaskCount,
    openTaskBadge: openTaskCount > 0 ? badgeLabel(openTaskCount) : "",
    /** 回收站筛选下额外展示的只读聊天 */
    recycleChats: recycleChatRows,
    archiveError: archive.error,
  };
}
