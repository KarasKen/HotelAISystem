import { t, useLlmPage, type LlmProviderView, type Session } from "@hotel/client-core";

type LlmState = ReturnType<typeof useLlmPage>;

function ProviderCard(props: { view: LlmProviderView; llm: LlmState }) {
  const { view, llm } = props;
  return (
    <div className="panel" style={{ boxShadow: "none", border: "1px solid #e4e9f0" }}>
      <h3>{view.title}</h3>
      <p className="muted">{view.keyStatusText}</p>
      {view.usageText ? <p className="muted">{view.usageText}</p> : null}
      {view.blocks.map((block, index) =>
        block.kind === "note" ? (
          <p key={`note-${index}`} className="muted">
            {block.text}
          </p>
        ) : (
          <label key={block.spec.key}>
            {block.spec.label}
            <input
              type={block.spec.secret ? "password" : "text"}
              value={block.value}
              onChange={(event) => llm.setField(view.provider, block.spec.key, event.target.value)}
              autoComplete="off"
              {...(block.spec.placeholder ? { placeholder: block.spec.placeholder } : {})}
            />
          </label>
        ),
      )}
      <div className="row">
        <button
          type="button"
          className="primary"
          disabled={view.busy}
          onClick={() => void llm.save(view.provider)}
        >
          {t("保存")}
        </button>
        <button type="button" disabled={view.busy} onClick={() => void llm.saveAsDefault(view.provider)}>
          {t("设为默认并启用")}
        </button>
        {view.canProbe ? (
          <>
            <button type="button" disabled={view.busy} onClick={() => void llm.probe(view.provider)}>
              {t("探测调用")}
            </button>
            <button type="button" disabled={view.busy} onClick={() => void llm.refreshUsage(view.provider)}>
              {t("刷新费用")}
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}

export function LlmPage(props: { session: Session }) {
  const llm = useLlmPage(props.session);
  return (
    <section className="panel">
      <h2>{llm.title}</h2>
      <p className="muted">{llm.intro}</p>
      {llm.loading ? <p>{t("加载中…")}</p> : null}
      {llm.error ? <p className="error">{llm.error}</p> : null}
      {llm.message ? <p className="muted">{llm.message}</p> : null}
      <div className="form-grid">
        {llm.providers.map((view) => (
          <ProviderCard key={view.provider} view={view} llm={llm} />
        ))}
      </div>
    </section>
  );
}
