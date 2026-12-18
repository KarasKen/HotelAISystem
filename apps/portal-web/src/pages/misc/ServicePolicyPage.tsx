import { useState } from "react";
import { KNOWLEDGE_FILE_ACCEPT, useHotelKnowledge, useServicePolicy, type Session } from "@hotel/client-core";

function readLocalFile(file: File, onReady: (name: string, dataUrl: string) => void, onError: (message: string) => void) {
  if (file.size > 6 * 1024 * 1024) {
    onError("文件请小于 6MB");
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const result = typeof reader.result === "string" ? reader.result : "";
    if (!result) onError("文件读取失败");
    else onReady(file.name, result);
  };
  reader.onerror = () => onError("文件读取失败");
  reader.readAsDataURL(file);
}

function HotelKnowledgePanel(props: { session: Session; activeRegion?: string | undefined }) {
  const kb = useHotelKnowledge(props.session, props.activeRegion);
  const [fileError, setFileError] = useState<string | null>(null);
  return (
    <div className="policy-section">
      <h3>{kb.title}</h3>
      <p className="muted">{kb.hint}</p>
      {kb.canCompose ? (
        <p className="muted">
          每次整理生成一条记录。可粘贴文本，或上传文本、图片、PDF、Word、Excel、PPT、思维导图，也可填网页链接。
        </p>
      ) : null}
      {kb.error || fileError ? <p className="error">{kb.error || fileError}</p> : null}
      {kb.notice ? <p className="muted">{kb.notice}</p> : null}
      {kb.canCompose ? (
      <>
      <textarea
        rows={5}
        value={kb.text}
        placeholder="粘贴酒店介绍、特色，或客人常问问题的答案"
        onChange={(event) => kb.setText(event.target.value)}
      />
      <label>
        网页链接
        <input
          value={kb.url}
          placeholder="https://"
          onChange={(event) => kb.setUrl(event.target.value)}
        />
      </label>
      <label className="kb-upload">
        上传文本 / 图片 / PDF / Word / 思维导图
        <input
          type="file"
          accept={KNOWLEDGE_FILE_ACCEPT}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            readLocalFile(file, (name, dataUrl) => {
              setFileError(null);
              kb.setFile(name, dataUrl);
            }, setFileError);
          }}
        />
      </label>
      {kb.fileName ? (
        <p className="muted">
          已选 {kb.fileName}
          <button type="button" className="linkish" onClick={kb.clearFile}>
            移除
          </button>
        </p>
      ) : null}
      <button type="button" className="action-chip" disabled={!kb.canSubmit} onClick={() => void kb.submit()}>
        {kb.busy ? "整理中…" : "整理进知识库"}
      </button>
      </>
      ) : null}
      <div className="account-groups">
        <strong>生成记录</strong>
        {kb.records.length === 0 ? <p className="muted">还没有生成记录。</p> : null}
        {kb.records.map((record) => (
          <button
            key={record.id}
            type="button"
            className="account-row"
            style={{ width: "100%", textAlign: "left", background: "transparent", cursor: "pointer" }}
            onClick={() => void kb.openSource(record.id)}
          >
            <div>
              <strong>{record.timeText}</strong>
              {record.scopeText ? <span className="muted"> · {record.scopeText}</span> : null}
              <p className="muted">
                {record.fileLabel ? `文件：${record.fileLabel}` : record.title}
                {" · "}
                {record.summary}
              </p>
            </div>
            {record.can_delete ? (
              <span
                className="action-chip danger"
                onClick={(event) => {
                  event.stopPropagation();
                  void kb.removeSource(record.id);
                }}
              >
                删除
              </span>
            ) : null}
          </button>
        ))}
      </div>
      {kb.preview ? (
        <div className="policy-section">
          <button type="button" className="linkish" onClick={kb.closePreview}>
            ← 返回记录列表
          </button>
          <h3>{kb.preview.timeText}</h3>
          {kb.preview.fileName ? <p className="muted">文件：{kb.preview.fileName}</p> : null}
          {kb.preview.mime.startsWith("image/") && kb.preview.dataUrl ? (
            <img src={kb.preview.dataUrl} alt={kb.preview.fileName} style={{ maxWidth: "100%" }} />
          ) : null}
          {kb.preview.mime.includes("pdf") && kb.preview.dataUrl ? (
            <iframe title={kb.preview.fileName || "pdf"} src={kb.preview.dataUrl} style={{ width: "100%", height: 420, border: 0 }} />
          ) : null}
          {kb.preview.text ? <pre className="muted" style={{ whiteSpace: "pre-wrap" }}>{kb.preview.text}</pre> : null}
          <strong>这次产出的知识点</strong>
          {kb.preview.facts.length === 0 ? <p className="muted">这条记录没有留下知识点。</p> : null}
          <div className="policy-tags">
            {kb.preview.facts.map((fact) => (
              <span key={fact.id} className="policy-tag rule block">
                <span>{fact.line}</span>
              </span>
            ))}
          </div>
          {kb.preview.canDelete ? (
            <button type="button" className="action-chip danger" disabled={kb.busy} onClick={() => void kb.removeSource(kb.preview!.id)}>
              删除这条记录
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** 本店特色：服务类目 / 禁止类目 / 酒店规矩 / 本店信息知识库 */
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
      <HotelKnowledgePanel session={props.session} activeRegion={props.activeRegion} />
    </section>
  );
}