import { useState } from "react";
import { errorMessage, useApi } from "../../client";
import { t, tk } from "../../i18n";
import { canActOnTasks, serviceLabel, statusLabel } from "../../labels";
import type { Session } from "../../session";
import { useMiscLoad } from "./useMiscLoad";

type TaskRow = {
  id: string;
  service_code: string;
  status: string;
  priority: string;
  version: number;
  room_id: string | null;
};

export type TasksPageAction = { action: "accept" | "complete"; label: string };

export const TASKS_PAGE_ACTIONS: readonly TasksPageAction[] = [
  { action: "accept", label: tk("接单") },
  { action: "complete", label: tk("完成") },
];

export type TasksPageItem = {
  id: string;
  title: string;
  statusText: string;
  priority: string;
  /** 当前角色可接单/完成时才有按钮 */
  actions: readonly TasksPageAction[];
};

export type TasksPageState = {
  title: string;
  items: TasksPageItem[];
  loading: boolean;
  error: string | null;
  emptyText: string | null;
  /** 正在处理的任务 id */
  busyId: string | null;
  act: (taskId: string, action: TasksPageAction["action"]) => Promise<void>;
  reload: () => void;
};

/** 任务列表（简版看板）：取数 + 接单/完成 */
export function useTasksPage(session: Session): TasksPageState {
  const api = useApi();
  const { hotelId, branchId, accessToken, role } = session;
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const { data, error, loading, reload } = useMiscLoad(
    (call) =>
      call<{ items: TaskRow[] }>("/v1/tasks", {
        query: { hotel_id: hotelId, branch_id: branchId },
      }),
    [accessToken, hotelId, branchId],
  );
  const rows = data?.items ?? [];
  const canAct = canActOnTasks(role);

  async function act(taskId: string, action: TasksPageAction["action"]) {
    const task = rows.find((row) => row.id === taskId);
    if (!task) return;
    setActionError(null);
    setBusyId(taskId);
    try {
      await api(`/v1/tasks/${task.id}/actions`, {
        method: "POST",
        body: { action, expected_version: task.version },
      });
      reload();
    } catch (err) {
      setActionError(errorMessage(err, t("操作失败")));
    } finally {
      setBusyId(null);
    }
  }

  const actions = canAct ? TASKS_PAGE_ACTIONS.map((item) => ({ action: item.action, label: t(item.label) })) : [];
  const items = rows.map((task) => ({
    id: task.id,
    title: serviceLabel(task.service_code),
    statusText: statusLabel(task.status),
    priority: task.priority,
    actions,
  }));

  return {
    title: t("任务"),
    items,
    loading,
    error: actionError ?? error,
    emptyText: !loading && !error && items.length === 0 ? t("当前没有可见任务。") : null,
    busyId,
    act,
    reload,
  };
}
