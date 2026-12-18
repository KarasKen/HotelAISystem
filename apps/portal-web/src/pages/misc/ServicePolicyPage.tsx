import { useServicePolicy, type Session } from "@hotel/client-core";

/** 服务类目 / 禁止类目 / 酒店规矩（老板、经理维护），标签方式管理：输入回车添加，点 × 删除 */
export function ServicePolicyPage(props: { session: Session; activeRegion?: string | undefined }) {
  const state = useServicePolicy(props.session, props.activeRegion);
  return (
    <section className="panel">
      <h2>{state.title}</h2>
      <p className="muted">{state.description}</p>
      <p className="muted">{state.scopeText}</p>
      <p className="muted">{state.baselineText}</p>
      {state.error ? <p className="error">{state.error}</p> : null}
      {state.notice ? <p className="muted">{state.notice}</p> : null}
      {state.sections.map((section) => (
        <div key={section.kind} className="policy-section">
          <h3>{section.title}</h3>
          <p className="muted">{section.hint}</p>
          <div className="policy-tags">
            {section.items.length === 0 ? <span className="muted">{section.emptyText}</span> : null}
            {section.items.map((item) => (
              <span
                key={item.id}
                className={`policy-tag ${section.kind}${item.inherited ? " inherited" : ""}${section.kind === "rule" ? " block" : ""}`}
                title={
                  item.inherited
                    ? item.scopeText === "副总统一"
                      ? "副总总设置，本店只能查看；要修改请副总在全局模式下操作"
                      : "老板总设置，下级只能查看；要修改请老板在全局模式下操作"
                    : undefined
                }
              >
                {item.inherited ? <em>🔒 {item.scopeText}</em> : null}
                <span>{item.label}</span>
                {item.canDelete ? (
                  <button
                    type="button"
                    aria-label={`删除 ${item.label}`}
                    onClick={() => void state.remove(item)}
                  >
                    ×
                  </button>
                ) : null}
              </span>
            ))}
          </div>
          <form
            className="policy-add"
            onSubmit={(event) => {
              event.preventDefault();
              if (section.canAdd) void section.add();
            }}
          >
            <input
              value={section.draft}
              placeholder={section.inputPlaceholder}
              onChange={(e) => section.setDraft(e.target.value)}
            />
            <button type="submit" className="action-chip" disabled={!section.canAdd}>
              {section.addLabel}
            </button>
          </form>
        </div>
      ))}
    </section>
  );
}