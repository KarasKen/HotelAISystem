import { Pressable, Text, TextInput, View } from "react-native";
import { useServicePolicy, type Session } from "@hotel/client-core";
import { miscStyles as s } from "./miscStyles";

const KIND_COLOR = {
  service: { bg: "#e6f1ea", fg: "#2f6b45" },
  forbidden: { bg: "#f8e5e5", fg: "#9b2c2c" },
  rule: { bg: "#eef1f6", fg: "#33415c" },
} as const;

/** 服务类目 / 禁止类目 / 酒店规矩（老板、经理维护），标签方式管理：输入回车添加，点 × 删除 */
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
    </View>
  );
}