import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import {
  t,
  useTokenUsagePage,
  type Session,
  type TokenUsageHistoryState,
  type TokenUsageListState,
  type TokenUsagePageState,
  type TokenUsagePagerState,
  type TokenUsagePeriod,
} from "@hotel/client-core";
import { miscStyles as s } from "./miscStyles";

export function TokenUsagePage(props: { session: Session; activeRegion?: string | undefined }) {
  const usage = useTokenUsagePage(props.session, props.activeRegion);
  return (
    <View style={s.card}>
      {usage.screen !== "overview" ? (
        <Pressable onPress={usage.back}>
          <Text style={ts.back}>{usage.backText}</Text>
        </Pressable>
      ) : null}
      <Text style={s.cardTitle}>{usage.title}</Text>
      <Text style={s.muted}>{usage.description}</Text>
      {usage.screen === "overview" ? <Overview usage={usage} /> : null}
      {usage.screen === "ais" ? <UsageList usage={usage} list={usage.aiList} /> : null}
      {usage.screen === "branches" ? <UsageList usage={usage} list={usage.branchList} /> : null}
      {usage.screen === "history" ? <History history={usage.history} /> : null}
    </View>
  );
}

function Chips(props: {
  items: Array<{ id: string; label: string; active: boolean }>;
  onPick: (id: string) => void;
  allKey: string;
}) {
  return (
    <View style={s.buttonRow}>
      {props.items.map((item) => (
        <Pressable
          key={item.id || props.allKey}
          style={[ts.chip, item.active && ts.chipActive]}
          onPress={() => props.onPick(item.id)}
        >
          <Text style={item.active ? ts.chipActiveText : ts.chipText}>{item.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function Filters({ usage }: { usage: TokenUsagePageState }) {
  return (
    <>
      <TextInput
        style={s.input}
        value={usage.query}
        placeholder={t("智能归类：客房 / 前台 / 知识整理 / AI 名称")}
        onChangeText={usage.setQuery}
      />
      {usage.classifiedHint ? (
        <Text style={s.muted}>{t("已归类：{hint}", { hint: usage.classifiedHint })}</Text>
      ) : null}
      <Chips items={usage.periods} onPick={(id) => usage.setPeriod(id as TokenUsagePeriod)} allKey="all" />
      <Chips items={usage.kindChips} onPick={usage.setKind} allKey="all-kind" />
      <Chips items={usage.purposeChips} onPick={usage.setPurpose} allKey="all-purpose" />
    </>
  );
}

function Pager({ pager }: { pager: TokenUsagePagerState | null }) {
  if (!pager) return null;
  return (
    <View style={ts.pager}>
      <Pressable disabled={!pager.canPrev} onPress={pager.prevPage} hitSlop={8}>
        <Text style={pager.canPrev ? ts.pagerLink : ts.pagerOff}>{t("上一页")}</Text>
      </Pressable>
      <View style={ts.pagerJump}>
        <Text style={s.muted}>{t("第")}</Text>
        <TextInput
          style={ts.pagerInput}
          value={pager.pageInput}
          onChangeText={pager.setPageInput}
          onBlur={() => pager.goToPage(pager.pageInput)}
          onSubmitEditing={() => pager.goToPage(pager.pageInput)}
          keyboardType="number-pad"
          returnKeyType="done"
          selectTextOnFocus
        />
        <Text style={s.muted}>{t("/ {total} 页", { total: pager.totalPages })}</Text>
        <Pressable onPress={() => pager.goToPage(pager.pageInput)} hitSlop={8}>
          <Text style={ts.pagerLink}>{t("跳转")}</Text>
        </Pressable>
      </View>
      <Pressable disabled={!pager.canNext} onPress={pager.nextPage} hitSlop={8}>
        <Text style={pager.canNext ? ts.pagerLink : ts.pagerOff}>{t("下一页")}</Text>
      </Pressable>
    </View>
  );
}

function Overview({ usage }: { usage: TokenUsagePageState }) {
  return (
    <>
      <Filters usage={usage} />
      {usage.error ? <Text style={s.error}>{usage.error}</Text> : null}
      <View style={ts.stats}>
        {usage.stats.map((item) => (
          <View key={item.label} style={ts.stat}>
            <Text style={s.muted}>{item.label}</Text>
            <Text style={s.rowTitle}>{item.value}</Text>
          </View>
        ))}
      </View>
      {usage.unassignedText ? <Text style={s.muted}>{usage.unassignedText}</Text> : null}
      {usage.entries.map((entry) => (
        <Pressable key={entry.id} style={s.settingsItem} onPress={entry.open}>
          <View style={s.settingsItemText}>
            <Text style={s.settingsItemTitle}>{entry.title}</Text>
            <Text style={s.muted}>{entry.subtitle}</Text>
          </View>
          <Text style={s.muted}>›</Text>
        </Pressable>
      ))}
      {usage.kindRows.length > 0 ? <Text style={s.sectionTitle}>{t("按 AI 类型")}</Text> : null}
      {usage.kindRows.map((row) => (
        <View key={row.id} style={s.listRow}>
          <Text style={s.rowTitle}>{row.title}</Text>
          <Text style={s.muted}>{row.tokensText}</Text>
        </View>
      ))}
      {usage.purposeRows.length > 0 ? <Text style={s.sectionTitle}>{t("按用途")}</Text> : null}
      {usage.purposeRows.map((row) => (
        <View key={row.id} style={s.listRow}>
          <Text style={s.rowTitle}>{row.title}</Text>
          <Text style={s.muted}>{row.tokensText}</Text>
        </View>
      ))}
    </>
  );
}

function UsageList({ usage, list }: { usage: TokenUsagePageState; list: TokenUsageListState }) {
  return (
    <>
      <Filters usage={usage} />
      <Text style={s.muted}>{list.hint}</Text>
      {list.error ? <Text style={s.error}>{list.error}</Text> : null}
      {list.loading && list.rows.length === 0 ? <Text style={s.muted}>{t("加载中…")}</Text> : null}
      {list.emptyText ? <Text style={s.muted}>{list.emptyText}</Text> : null}
      <View style={list.loading ? ts.dim : undefined}>
        {list.rows.map((row) => (
          <Pressable key={row.id} style={ts.listRow} disabled={!row.open} onPress={row.open ?? undefined}>
            <View style={ts.rank}>
              <Text style={ts.rankText}>{row.rank}</Text>
            </View>
            <View style={s.settingsItemText}>
              <Text style={s.rowTitle}>{row.title}</Text>
              <Text style={s.muted}>{row.subtitle}</Text>
            </View>
            <View style={ts.amount}>
              <Text style={s.rowTitle}>{row.tokensText}</Text>
              {row.shareText ? <Text style={s.muted}>{row.shareText}</Text> : null}
            </View>
          </Pressable>
        ))}
      </View>
      {list.pager ? <Text style={ts.pagerTotal}>{list.pager.totalText}</Text> : null}
      <Pager pager={list.pager} />
    </>
  );
}

function History({ history }: { history: TokenUsageHistoryState }) {
  return (
    <>
      {history.targetText ? (
        <View style={ts.targetRow}>
          <Text style={s.rowTitle}>{history.targetText}</Text>
          <Pressable onPress={history.clearTarget}>
            <Text style={ts.pagerLink}>{t("看全部")}</Text>
          </Pressable>
        </View>
      ) : null}
      <View style={s.buttonRow}>
        {history.presets.map((item) => (
          <Pressable key={item.id} style={[ts.chip, item.active && ts.chipActive]} onPress={item.apply}>
            <Text style={item.active ? ts.chipActiveText : ts.chipText}>{item.label}</Text>
          </Pressable>
        ))}
      </View>
      <View style={s.innerCard}>
        <View style={ts.calendarHead}>
          <Pressable disabled={!history.canPrevMonth} onPress={history.prevMonth} hitSlop={10}>
            <Text style={history.canPrevMonth ? ts.monthArrow : ts.monthArrowOff}>‹</Text>
          </Pressable>
          <Text style={s.rowTitle}>{history.monthTitle}</Text>
          <Pressable disabled={!history.canNextMonth} onPress={history.nextMonth} hitSlop={10}>
            <Text style={history.canNextMonth ? ts.monthArrow : ts.monthArrowOff}>›</Text>
          </Pressable>
        </View>
        <View style={ts.week}>
          {history.weekHead.map((label) => (
            <Text key={label} style={ts.weekday}>
              {label}
            </Text>
          ))}
        </View>
        {history.weeks.map((week, index) => (
          <View key={week[0]?.key ?? index} style={ts.week}>
            {week.map((cell) =>
              cell.day === null ? (
                <View key={cell.key} style={ts.day} />
              ) : (
                <Pressable
                  key={cell.key}
                  disabled={cell.disabled}
                  onPress={cell.pick}
                  style={[
                    ts.day,
                    cell.inRange && ts.dayInRange,
                    (cell.isStart || cell.isEnd) && ts.dayEdge,
                    cell.isPending && ts.dayPending,
                  ]}
                >
                  <Text
                    style={[
                      ts.dayText,
                      cell.disabled && ts.dayDisabled,
                      cell.isToday && ts.dayToday,
                      (cell.isStart || cell.isEnd) && ts.dayEdgeText,
                    ]}
                  >
                    {cell.day}
                  </Text>
                  <Text style={[ts.dayTokens, (cell.isStart || cell.isEnd) && ts.dayEdgeTokens]}>
                    {cell.tokensText}
                  </Text>
                </Pressable>
              ),
            )}
          </View>
        ))}
        <Text style={ts.hint}>{history.pickHint}</Text>
      </View>
      <Text style={s.muted}>{history.rangeText}</Text>
      <View style={ts.stats}>
        {history.summary.map((item) => (
          <View key={item.label} style={ts.stat}>
            <Text style={s.muted}>{item.label}</Text>
            <Text style={s.rowTitle}>{item.value}</Text>
          </View>
        ))}
      </View>
      <Chips items={history.kindChips} onPick={history.setKind} allKey="all-kind" />
      <Chips items={history.purposeChips} onPick={history.setPurpose} allKey="all-purpose" />
      {history.error ? <Text style={s.error}>{history.error}</Text> : null}
      {history.loading && history.groups.length === 0 ? <Text style={s.muted}>{t("加载中…")}</Text> : null}
      {history.emptyText ? <Text style={s.muted}>{history.emptyText}</Text> : null}
      <View style={history.loading ? ts.dim : undefined}>
        {history.groups.map((group) => (
          <View key={group.key} style={ts.dayGroup}>
            <View style={ts.dayGroupHead}>
              <Text style={s.rowTitle}>{group.title}</Text>
              <Text style={s.muted}>{group.subtotalText}</Text>
            </View>
            {group.items.map((item) => (
              <View key={item.id} style={ts.statementItem}>
                <Text style={ts.time}>{item.time}</Text>
                <View style={s.settingsItemText}>
                  <Text style={s.rowTitle}>{item.title}</Text>
                  <Text style={s.muted}>{item.meta.join(" · ")}</Text>
                </View>
                <Text style={s.rowTitle}>{item.tokensText}</Text>
              </View>
            ))}
          </View>
        ))}
      </View>
      {history.pager ? <Text style={ts.pagerTotal}>{history.pager.totalText}</Text> : null}
      <Pager pager={history.pager} />
    </>
  );
}

const ts = StyleSheet.create({
  back: { color: "#1f3b57", fontWeight: "600" },
  chip: { borderWidth: 1, borderColor: "#d5dbe3", borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  chipActive: { backgroundColor: "#1f3b57", borderColor: "#1f3b57" },
  chipText: { color: "#1c2430", fontSize: 13 },
  chipActiveText: { color: "white", fontSize: 13, fontWeight: "600" },
  stats: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  stat: {
    flexBasis: "47%",
    flexGrow: 1,
    borderWidth: 1,
    borderColor: "#e4e9f0",
    borderRadius: 12,
    padding: 10,
    gap: 2,
    backgroundColor: "#f7f9fc",
  },
  pager: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", marginTop: 4, gap: 8 },
  pagerLink: { color: "#1f3b57", fontWeight: "600" },
  pagerOff: { color: "#c3cad3" },
  pagerJump: { flexDirection: "row", alignItems: "center", gap: 6 },
  pagerInput: {
    width: 56,
    borderWidth: 1,
    borderColor: "#d5dbe3",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    textAlign: "center",
  },
  pagerTotal: { color: "#7a8899", fontSize: 12, textAlign: "center", marginTop: 4 },
  dim: { opacity: 0.55 },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#eef2f6",
  },
  rank: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: "#eef2f7",
    alignItems: "center",
    justifyContent: "center",
  },
  rankText: { fontSize: 12, color: "#50627a" },
  amount: { alignItems: "flex-end" },
  targetRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  calendarHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  monthArrow: { fontSize: 22, color: "#1f3b57", paddingHorizontal: 8 },
  monthArrowOff: { fontSize: 22, color: "#c3cad3", paddingHorizontal: 8 },
  week: { flexDirection: "row" },
  weekday: { flex: 1, textAlign: "center", fontSize: 12, color: "#7a8899" },
  day: { flex: 1, alignItems: "center", paddingVertical: 5, minHeight: 42 },
  dayInRange: { backgroundColor: "#e8f0f9" },
  dayEdge: { backgroundColor: "#1f3b57", borderRadius: 8 },
  dayPending: { borderWidth: 2, borderColor: "#f59e0b", borderRadius: 8 },
  dayText: { fontSize: 14, color: "#1c2430" },
  dayDisabled: { color: "#c3cad3" },
  dayToday: { fontWeight: "700", textDecorationLine: "underline" },
  dayEdgeText: { color: "white" },
  dayTokens: { fontSize: 9, color: "#c2410c", minHeight: 11 },
  dayEdgeTokens: { color: "#ffd8b5" },
  hint: { fontSize: 12, color: "#7a8899" },
  dayGroup: { borderWidth: 1, borderColor: "#e4e9f0", borderRadius: 12, overflow: "hidden", marginBottom: 10 },
  dayGroupHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: "#f4f6f9",
  },
  statementItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: "#eef1f5",
  },
  time: { width: 42, color: "#7a8899" },
});
