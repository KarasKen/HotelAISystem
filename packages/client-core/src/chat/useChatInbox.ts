import { useCallback, useMemo, useState } from "react";
import { useApi } from "../client";
import { t } from "../i18n";
import { systemText } from "../labels";
import {
  badgeLabel,
  matchPersonKeyword,
  matchSessionKeyword,
  personRowView,
  sessionInRegion,
  sessionRowView,
  sortSessionRows,
} from "./helpers";
import type { ChatInbox, ChatContactGroupView, ChatContactMode, ChatSessionRowView } from "./types";

export type UseChatInboxParams = {
  role: string;
  region: string;
  /** 已转小写并 trim 的搜索词 */
  keyword: string;
  ownerHideAi: boolean;
  contactMode: ChatContactMode;
  pinnedKeys: string[];
};

/** 收件箱：会话/联系人/分店数据与派生列表 */
export function useChatInbox(params: UseChatInboxParams) {
  const api = useApi();
  const { role, region, keyword, ownerHideAi, contactMode, pinnedKeys } = params;
  const [inbox, setInbox] = useState<ChatInbox | null>(null);

  const fetchInbox = useCallback(async (): Promise<ChatInbox> => {
    const data = await api<ChatInbox>("/v1/chat/inbox");
    setInbox(data);
    return data;
  }, [api]);

  const people = useMemo(() => inbox?.people ?? [], [inbox]);
  const branches = useMemo(() => inbox?.branches ?? [], [inbox]);

  const regionSessions = useMemo(
    () => (inbox?.sessions ?? []).filter((item) => sessionInRegion(item, region, people)),
    [inbox, region, people],
  );

  const sessionRows = useMemo<ChatSessionRowView[]>(() => {
    const scoped =
      role === "hotel_owner" && ownerHideAi
        ? regionSessions.filter((item) => item.kind !== "ai" && item.role !== "ai")
        : regionSessions;
    const filtered = scoped.filter((item) => matchSessionKeyword(item, keyword));
    return sortSessionRows(filtered.map((item) => sessionRowView(item, pinnedKeys)));
  }, [regionSessions, keyword, pinnedKeys, ownerHideAi, role]);

  /** 通讯录里的「人员群」 */
  const groupRows = useMemo<ChatSessionRowView[]>(
    () =>
      regionSessions
        .filter((item) => item.kind === "group")
        .filter((item) => !keyword || `${item.title} ${systemText(item.title)}`.toLowerCase().includes(keyword))
        .map((item) => sessionRowView(item, pinnedKeys)),
    [regionSessions, keyword, pinnedKeys],
  );

  const contactGroups = useMemo<ChatContactGroupView[]>(() => {
    const rows = people.filter(
      (item) => (region === "all" || item.branch_id === region) && matchPersonKeyword(item, keyword),
    );
    if (contactMode === "all") return [{ title: t("全员"), items: rows.map(personRowView) }];
    const groups = new Map<string, typeof rows>();
    for (const person of rows) {
      const key = person.branch_name ?? t("酒店");
      groups.set(key, [...(groups.get(key) ?? []), person]);
    }
    return [...groups.entries()].map(([title, items]) => ({ title, items: items.map(personRowView) }));
  }, [people, region, keyword, contactMode]);

  const unreadTotal = useMemo(
    () => regionSessions.reduce((sum, item) => sum + item.unread_count, 0),
    [regionSessions],
  );

  const regionLabel =
    region === "all" ? t("全局") : (branches.find((branch) => branch.branch_id === region)?.display_name ?? t("全局"));

  return {
    inbox,
    people,
    branches,
    fetchInbox,
    sessionRows,
    groupRows,
    contactGroups,
    unreadTotal,
    unreadBadge: unreadTotal > 0 ? badgeLabel(unreadTotal) : "",
    regionLabel,
  };
}
