import { Pressable, Text, TextInput, View } from "react-native";
import { t, useLlmPage, type LlmProviderView, type Session } from "@hotel/client-core";
import { miscStyles as s } from "./miscStyles";

type LlmState = ReturnType<typeof useLlmPage>;

function ActionButton(props: { label: string; disabled: boolean; primary?: boolean; onPress: () => void }) {
  return (
    <Pressable
      style={[props.primary ? s.button : s.buttonGhost, props.disabled ? s.buttonDisabled : null]}
      disabled={props.disabled}
      onPress={props.onPress}
    >
      <Text style={props.primary ? s.buttonText : s.buttonGhostText}>{props.label}</Text>
    </Pressable>
  );
}

function ProviderCard(props: { view: LlmProviderView; llm: LlmState }) {
  const { view, llm } = props;
  return (
    <View style={s.innerCard}>
      <Text style={s.sectionTitle}>{view.title}</Text>
      <Text style={s.muted}>{view.keyStatusText}</Text>
      {view.usageText ? <Text style={s.muted}>{view.usageText}</Text> : null}
      {view.blocks.map((block, index) =>
        block.kind === "note" ? (
          <Text key={`note-${index}`} style={s.muted}>
            {block.text}
          </Text>
        ) : (
          <View key={block.spec.key}>
            <Text style={s.muted}>{block.spec.label}</Text>
            <TextInput
              style={s.input}
              value={block.value}
              onChangeText={(value) => llm.setField(view.provider, block.spec.key, value)}
              secureTextEntry={block.spec.secret}
              autoCapitalize="none"
              autoCorrect={false}
              {...(block.spec.placeholder ? { placeholder: block.spec.placeholder } : {})}
            />
          </View>
        ),
      )}
      <View style={s.buttonRow}>
        <ActionButton primary label={t("保存")} disabled={view.busy} onPress={() => void llm.save(view.provider)} />
        <ActionButton
          label={t("设为默认并启用")}
          disabled={view.busy}
          onPress={() => void llm.saveAsDefault(view.provider)}
        />
        {view.canProbe ? (
          <>
            <ActionButton label={t("探测调用")} disabled={view.busy} onPress={() => void llm.probe(view.provider)} />
            <ActionButton
              label={t("刷新费用")}
              disabled={view.busy}
              onPress={() => void llm.refreshUsage(view.provider)}
            />
          </>
        ) : null}
      </View>
    </View>
  );
}

export function LlmPage(props: { session: Session }) {
  const llm = useLlmPage(props.session);
  return (
    <View style={s.card}>
      <Text style={s.cardTitle}>{llm.title}</Text>
      <Text style={s.muted}>{llm.intro}</Text>
      {llm.loading ? <Text style={s.muted}>{t("加载中…")}</Text> : null}
      {llm.error ? <Text style={s.error}>{llm.error}</Text> : null}
      {llm.message ? <Text style={s.muted}>{llm.message}</Text> : null}
      {llm.providers.map((view) => (
        <ProviderCard key={view.provider} view={view} llm={llm} />
      ))}
    </View>
  );
}
