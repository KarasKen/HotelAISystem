import { Pressable, Text, TextInput, View } from "react-native";
import { KNOWLEDGE_FILE_ACCEPT, t, useHotelKnowledge, useServicePolicy, type Session } from "@hotel/client-core";
import { miscStyles as s } from "./miscStyles";

const KIND_COLOR = {
  service: { bg: "#e6f1ea", fg: "#2f6b45" },
  forbidden: { bg: "#f8e5e5", fg: "#9b2c2c" },
  rule: { bg: "#eef1f6", fg: "#33415c" },
} as const;

function pickKnowledgeFile(onReady: (name: string, dataUrl: string) => void, onError: (message: string) => void) {
  if (typeof document === "undefined") {
    onError(t("当前环境请先用粘贴文本或网页链接"));
    return;
  }
  const input = document.createElement("input");
  input.type = "file";
  input.accept = KNOWLEDGE_FILE_ACCEPT;
  input.onchange = () => {
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) {
      onError(t("文件请小于 6MB"));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      if (!result) onError(t("文件读取失败"));
      else onReady(file.name, result);
    };
    reader.onerror = () => onError(t("文件读取失败"));
    reader.readAsDataURL(file);
  };
  input.click();
}

function HotelKnowledgePanel(props: { session: Session; activeRegion?: string | undefined }) {
  const kb = useHotelKnowledge(props.session, props.activeRegion);
  return (
    <View style={{ gap: 8, marginTop: 16 }}>
      <Text style={s.sectionTitle}>{kb.title}</Text>
      <Text style={s.muted}>{kb.hint}</Text>
      {kb.canCompose ? (
        <Text style={s.muted}>
          {t("每次整理生成一条记录。可上传文本、图片、PDF、Word、Excel、PPT、思维导图，或填网页链接。")}
        </Text>
      ) : null}
      {kb.canCompose ? (
        <Pressable
          style={s.buttonGhost}
          onPress={() => pickKnowledgeFile(kb.setFile, () => undefined)}
        >
          <Text style={s.buttonGhostText}>{kb.fileName ? t("已选 {name}", { name: kb.fileName }) : t("上传文件")}</Text>
        </Pressable>
      ) : null}
      {kb.error ? <Text style={s.error}>{kb.error}</Text> : null}
      {kb.notice ? <Text style={s.muted}>{kb.notice}</Text> : null}
      {kb.canCompose ? (
      <>
      <TextInput
        style={[s.input, { minHeight: 96 }]}
        multiline
        value={kb.text}
        placeholder={t("粘贴酒店介绍、特色，或客人常问问题的答案")}
        onChangeText={kb.setText}
      />
      <TextInput
        style={s.input}
        value={kb.url}
        placeholder={t("网页链接 https://")}
        autoCapitalize="none"
        onChangeText={kb.setUrl}
      />
      <Pressable
        style={[s.buttonGhost, kb.canSubmit ? null : s.buttonDisabled]}
        disabled={!kb.canSubmit}
        onPress={() => void kb.submit()}
      >
        <Text style={s.buttonGhostText}>{kb.busy ? t("整理中…") : t("整理进知识库")}</Text>
      </Pressable>
      </>
      ) : null}
      <Text style={s.sectionTitle}>{t("生成记录")}</Text>
      {kb.records.length === 0 ? <Text style={s.muted}>{t("还没有生成记录。")}</Text> : null}
      {kb.records.map((record) => (
        <View key={record.id} style={{ gap: 4 }}>
          <Pressable onPress={() => void kb.openSource(record.id)}>
            <Text style={s.settingsItemTitle}>{record.timeText}</Text>
            <Text style={s.muted}>
              {record.scopeText ? `${record.scopeText} · ` : ""}
              {record.fileLabel ? t("文件：{name}", { name: record.fileLabel }) : record.title}
            </Text>
            <Text style={s.muted}>{record.summary}</Text>
          </Pressable>
          {record.can_delete ? (
            <Pressable onPress={() => void kb.removeSource(record.id)}>
              <Text style={s.link}>{t("删除")}</Text>
            </Pressable>
          ) : null}
        </View>
      ))}
      {kb.preview ? (
        <View style={{ gap: 6 }}>
          <Pressable onPress={kb.closePreview}>
            <Text style={s.link}>{t("← 返回记录列表")}</Text>
          </Pressable>
          <Text style={s.sectionTitle}>{kb.preview.timeText}</Text>
          {kb.preview.fileName ? (
            <Text style={s.muted}>{t("文件：{name}", { name: kb.preview.fileName })}</Text>
          ) : null}
          {kb.preview.text ? <Text style={s.muted}>{kb.preview.text}</Text> : null}
          <Text style={s.sectionTitle}>{t("这次产出的知识点")}</Text>
          {kb.preview.facts.length === 0 ? <Text style={s.muted}>{t("这条记录没有留下知识点。")}</Text> : null}
          {kb.preview.facts.map((fact) => (
            <Text key={fact.id} style={s.muted}>{fact.line}</Text>
          ))}
          {kb.preview.canDelete ? (
            <Pressable onPress={() => void kb.removeSource(kb.preview!.id)}>
              <Text style={s.link}>{t("删除这条记录")}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** 本店特色：服务类目 / 禁止类目 / 酒店规矩 / 本店信息知识库 */
export function ServicePolicyPage(props: { session: Session; activeRegion?: string | undefined }) {
  const state = useServicePolicy(props.session, props.activeRegion);
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{state.title}</Text>
      <Text style={s.muted}>{state.description}</Text>
      <Text style={s.muted}>{state.scopeText}</Text>
      <Text style={s.muted}>{state.baselineText}</Text>
      {state.error ? <Text style={s.error}>{state.error}</Text> : null}
      {state.notice ? <Text style={s.muted}>{state.notice}</Text> : null}
      {state.sections.map((section) => {
        const color = KIND_COLOR[section.kind];
        return (
          <View key={section.kind} style={{ gap: 8, marginTop: 10 }}>
            <Text style={s.sectionTitle}>{section.title}</Text>
            <Text style={s.muted}>{section.hint}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {section.items.length === 0 ? <Text style={s.muted}>{section.emptyText}</Text> : null}
              {section.items.map((item) => (
                <View
                  key={item.id}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 14,
                    backgroundColor: color.bg,
                    borderWidth: item.inherited ? 1 : 0,
                    borderColor: color.fg,
                    borderStyle: item.inherited ? "dashed" : "solid",
                    maxWidth: "100%",
                  }}
                >
                  {item.inherited ? (
                    <Text style={{ color: color.fg, fontSize: 11 }}>🔒 {item.scopeText}</Text>
                  ) : null}
                  <Text style={{ color: color.fg, flexShrink: 1 }}>{item.label}</Text>
                  {item.canDelete ? (
                    <Pressable onPress={() => void state.remove(item)} hitSlop={8}>
                      <Text style={{ color: color.fg, fontWeight: "700" }}>×</Text>
                    </Pressable>
                  ) : null}
                </View>
              ))}
            </View>
            <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
              <TextInput
                style={[s.input, { flex: 1 }]}
                value={section.draft}
                placeholder={section.inputPlaceholder}
                onChangeText={section.setDraft}
                onSubmitEditing={() => {
                  if (section.canAdd) void section.add();
                }}
                returnKeyType="done"
              />
              <Pressable
                style={[s.buttonGhost, section.canAdd ? null : s.buttonDisabled]}
                disabled={!section.canAdd}
                onPress={() => void section.add()}
              >
                <Text style={s.buttonGhostText}>{section.addLabel}</Text>
              </Pressable>
            </View>
          </View>
        );
      })}
      <HotelKnowledgePanel session={props.session} activeRegion={props.activeRegion} />
    </View>
  );
}