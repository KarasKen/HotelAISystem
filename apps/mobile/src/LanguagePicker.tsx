import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useLanguageSetting, type LanguageOption } from "@hotel/client-core";

function OptionList(props: { options: LanguageOption[]; onPick: (option: LanguageOption) => void }) {
  return (
    <View style={styles.grid} accessibilityRole="radiogroup">
      {props.options.map((item) => (
        <Pressable
          key={item.code}
          style={[styles.option, item.selected ? styles.optionOn : null]}
          accessibilityRole="radio"
          accessibilityState={{ checked: item.selected }}
          onPress={() => props.onPick(item)}
        >
          <Text style={[styles.optionText, item.selected ? styles.optionTextOn : null]}>{item.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** 紧凑版：地球图标 + 当前语言，点开弹出语言列表；放在登录页、客房页头部 */
export function LanguageButton(props: { dark?: boolean }) {
  const lang = useLanguageSetting();
  const [open, setOpen] = useState(false);
  const color = props.dark ? "#d7e3ee" : "#1f3b57";
  return (
    <>
      <Pressable
        style={styles.trigger}
        accessibilityRole="button"
        accessibilityLabel={lang.title}
        onPress={() => setOpen(true)}
        hitSlop={8}
      >
        <Ionicons name="globe-outline" size={20} color={color} />
        <Text style={[styles.triggerText, { color }]}>{lang.currentName}</Text>
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <Pressable style={styles.sheet} onPress={() => undefined}>
            <View style={styles.sheetHead}>
              <Ionicons name="globe-outline" size={20} color="#1f3b57" />
              <Text style={styles.sheetTitle}>{lang.title}</Text>
            </View>
            <ScrollView>
              <OptionList
                options={lang.options}
                onPick={(item) => {
                  setOpen(false);
                  lang.select(item.code);
                }}
              />
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

/** 个人设置里的语言区：每门语言一个按钮，当前语言高亮 */
export function LanguagePanel() {
  const lang = useLanguageSetting({ fromSettings: true });
  return (
    <View style={styles.card}>
      <View style={styles.sheetHead}>
        <Ionicons name="globe-outline" size={20} color="#1f3b57" />
        <Text style={styles.cardTitle}>{lang.title}</Text>
      </View>
      <Text style={styles.muted}>{lang.hint}</Text>
      <OptionList options={lang.options} onPick={(item) => lang.select(item.code)} />
    </View>
  );
}

const styles = StyleSheet.create({
  trigger: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 4 },
  triggerText: { fontSize: 13 },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.4)",
    justifyContent: "center",
    padding: 24,
  },
  sheet: {
    backgroundColor: "white",
    borderRadius: 16,
    padding: 16,
    maxHeight: "80%",
    width: "100%",
    maxWidth: 480,
    alignSelf: "center",
    gap: 12,
  },
  sheetHead: { flexDirection: "row", alignItems: "center", gap: 8 },
  sheetTitle: { fontSize: 17, fontWeight: "700", color: "#1c2430" },
  card: { backgroundColor: "white", borderRadius: 16, padding: 14, gap: 8, marginBottom: 12 },
  cardTitle: { fontSize: 18, fontWeight: "700", color: "#1c2430" },
  muted: { color: "#5c6b7a" },
  grid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 8 },
  option: {
    width: "48.5%",
    borderWidth: 1,
    borderColor: "#d5dbe3",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: "white",
  },
  optionOn: { backgroundColor: "#1f3b57", borderColor: "#1f3b57" },
  optionText: { color: "#1c2430" },
  optionTextOn: { color: "white", fontWeight: "600" },
});
