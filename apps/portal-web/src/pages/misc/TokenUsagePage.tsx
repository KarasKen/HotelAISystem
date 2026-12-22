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

export function TokenUsagePage(props: { session: Session; activeRegion?: string | undefined }) {
  const usage = useTokenUsagePage(props.session, props.activeRegion);
  return (
    <section className="panel token-usage">
      {usage.screen !== "overview" ? (
        <button type="button" className="linkish token-back" onClick={usage.back}>
          {usage.backText}
        </button>
      ) : null}
      <h2>{usage.title}</h2>
      <p className="muted">{usage.description}</p>
      {usage.screen === "overview" ? <Overview usage={usage} /> : null}
      {usage.screen === "ais" ? <UsageList usage={usage} list={usage.aiList} /> : null}
      {usage.screen === "branches" ? <UsageList usage={usage} list={usage.branchList} /> : null}
      {usage.screen === "history" ? <History history={usage.history} /> : null}
    </section>
  );
}

function Chips(props: {
  items: Array<{ id: string; label: string; active: boolean }>;
  onPick: (id: string) => void;
  allKey: string;
}) {
  return (
    <div className="tabs">
      {props.items.map((item) => (
        <button
          key={item.id || props.allKey}
          type="button"
          className={item.active ? "active" : undefined}
          onClick={() => props.onPick(item.id)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

function Filters({ usage }: { usage: TokenUsagePageState }) {
  return (
    <>
      <label>
        {t("智能归类查询")}
        <input
          value={usage.query}
          placeholder={t("例如：客房、前台、知识整理、某个 AI 名称")}
          onChange={(event) => usage.setQuery(event.target.value)}
        />
      </label>
      {usage.classifiedHint ? (
        <p className="muted">{t("已归类：{hint}", { hint: usage.classifiedHint })}</p>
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
    <div className="pager">
      <button type="button" className="linkish" disabled={!pager.canPrev} onClick={pager.prevPage}>
        {t("上一页")}
      </button>
      <div className="pager-jump">
        <label className="pager-jump-label">
          {t("第")}
          <input
            className="pager-input"
            type="number"
            min={1}
            max={pager.totalPages}
            value={pager.pageInput}
            onChange={(event) => pager.setPageInput(event.target.value)}
            onBlur={() => pager.goToPage(pager.pageInput)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                pager.goToPage(pager.pageInput);
              }
            }}
            aria-label={t("跳转到页码")}
          />
          {t("/ {total} 页", { total: pager.totalPages })}
        </label>
        <button type="button" className="linkish" onClick={() => pager.goToPage(pager.pageInput)}>
          {t("跳转")}
        </button>
        <span className="muted">{pager.totalText}</span>
      </div>
      <button type="button" className="linkish" disabled={!pager.canNext} onClick={pager.nextPage}>
        {t("下一页")}
      </button>
    </div>
  );
}

function Overview({ usage }: { usage: TokenUsagePageState }) {
  return (
    <>
      <Filters usage={usage} />
      {usage.error ? <p className="error">{usage.error}</p> : null}
      <div className="token-stats">
        {usage.stats.map((item) => (
          <article key={item.label} className="token-stat">
            <span className="muted">{item.label}</span>
            <strong>{item.value}</strong>
          </article>
        ))}
      </div>
      {usage.unassignedText ? <p className="muted">{usage.unassignedText}</p> : null}
      <div className="token-entries">
        {usage.entries.map((entry) => (
          <button key={entry.id} type="button" className="settings-item" onClick={entry.open}>
            <span>
              <strong>{entry.title}</strong>
              <br />
              <span className="muted">{entry.subtitle}</span>
            </span>
            <span aria-hidden>›</span>
          </button>
        ))}
      </div>
      {usage.kindRows.length > 0 ? (
        <>
          <h3>{t("按 AI 类型")}</h3>
          {usage.kindRows.map((row) => (
            <p key={row.id}>
              {row.title} · {row.tokensText}
            </p>
          ))}
        </>
      ) : null}
      {usage.purposeRows.length > 0 ? (
        <>
          <h3>{t("按用途")}</h3>
          {usage.purposeRows.map((row) => (
            <p key={row.id}>
              {row.title} · {row.tokensText}
            </p>
          ))}
        </>
      ) : null}
    </>
  );
}

function UsageList({ usage, list }: { usage: TokenUsagePageState; list: TokenUsageListState }) {
  return (
    <>
      <Filters usage={usage} />
      <p className="muted">{list.hint}</p>
      {list.error ? <p className="error">{list.error}</p> : null}
      {list.loading && list.rows.length === 0 ? <p className="muted">{t("加载中…")}</p> : null}
      {list.emptyText ? <p className="muted">{list.emptyText}</p> : null}
      <ol className={`token-list${list.loading ? " is-loading" : ""}`}>
        {list.rows.map((row) => (
          <li key={row.id}>
            <button type="button" className="token-list-row" disabled={!row.open} onClick={row.open ?? undefined}>
              <span className="token-rank">{row.rank}</span>
              <span className="token-list-main">
                <strong>{row.title}</strong>
                <span className="muted">{row.subtitle}</span>
              </span>
              <span className="token-list-amount">
                <strong>{row.tokensText}</strong>
                {row.shareText ? <span className="muted">{row.shareText}</span> : null}
              </span>
            </button>
          </li>
        ))}
      </ol>
      <Pager pager={list.pager} />
    </>
  );
}

function History({ history }: { history: TokenUsageHistoryState }) {
  return (
    <div className="token-history">
      {history.targetText ? (
        <p className="token-target">
          {history.targetText}
          <button type="button" className="linkish" onClick={history.clearTarget}>
            {t("看全部")}
          </button>
        </p>
      ) : null}
      <div className="tabs">
        {history.presets.map((item) => (
          <button key={item.id} type="button" className={item.active ? "active" : undefined} onClick={item.apply}>
            {item.label}
          </button>
        ))}
      </div>
      <div className="token-calendar">
        <div className="token-calendar-head">
          <button type="button" className="action-chip" disabled={!history.canPrevMonth} onClick={history.prevMonth}>
            ‹
          </button>
          <strong>{history.monthTitle}</strong>
          <button type="button" className="action-chip" disabled={!history.canNextMonth} onClick={history.nextMonth}>
            ›
          </button>
        </div>
        <div className="token-calendar-grid">
          {history.weekHead.map((label) => (
            <span key={label} className="token-calendar-weekday">
              {label}
            </span>
          ))}
          {history.weeks.flat().map((cell) =>
            cell.day === null ? (
              <span key={cell.key} />
            ) : (
              <button
                key={cell.key}
                type="button"
                disabled={cell.disabled}
                onClick={cell.pick}
                className={[
                  "token-day",
                  cell.inRange ? "in-range" : "",
                  cell.isStart ? "is-start" : "",
                  cell.isEnd ? "is-end" : "",
                  cell.isPending ? "is-pending" : "",
                  cell.isToday ? "is-today" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                <span>{cell.day}</span>
                <small>{cell.tokensText}</small>
              </button>
            ),
          )}
        </div>
        <p className="muted token-calendar-hint">{history.pickHint}</p>
      </div>
      <div className="token-statement-summary">
        <span className="muted">{history.rangeText}</span>
        <div className="token-stats">
          {history.summary.map((item) => (
            <article key={item.label} className="token-stat">
              <span className="muted">{item.label}</span>
              <strong>{item.value}</strong>
            </article>
          ))}
        </div>
      </div>
      <Chips items={history.kindChips} onPick={history.setKind} allKey="all-kind" />
      <Chips items={history.purposeChips} onPick={history.setPurpose} allKey="all-purpose" />
      {history.error ? <p className="error">{history.error}</p> : null}
      {history.loading && history.groups.length === 0 ? <p className="muted">{t("加载中…")}</p> : null}
      {history.emptyText ? <p className="muted">{history.emptyText}</p> : null}
      <div className={`token-statement${history.loading ? " is-loading" : ""}`}>
        {history.groups.map((group) => (
          <section key={group.key} className="token-statement-day">
            <header>
              <strong>{group.title}</strong>
              <span className="muted">{group.subtotalText}</span>
            </header>
            {group.items.map((item) => (
              <article key={item.id} className="token-statement-item">
                <span className="token-statement-time">{item.time}</span>
                <span className="token-list-main">
                  <strong>{item.title}</strong>
                  <span className="muted">{item.meta.join(" · ")}</span>
                </span>
                <strong className="token-list-amount">{item.tokensText}</strong>
              </article>
            ))}
          </section>
        ))}
      </div>
      <Pager pager={history.pager} />
    </div>
  );
}
