import { useEffect, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { t, type PlatformUi } from "@hotel/client-core";

/**
 * 移动端的弹窗实现：iOS / Android / Expo Web 一致使用应用内对话框，
 * 业务逻辑（何时确认、问什么）都在 client-core，这里只负责渲染。
 */
type DialogRequest =
  | { kind: "alert"; title: string; message: string; resolve: () => void }
  | { kind: "confirm"; title: string; message: string; resolve: (ok: boolean) => void }
  | {
      kind: "prompt";
      title: string;
      message: string;
      defaultValue: string;
      password?: boolean;
      resolve: (value: string | null) => void;
    };

const queue: DialogRequest[] = [];
let showNext: (() => void) | null = null;

function enqueue(request: DialogRequest) {
  queue.push(request);
  showNext?.();
}

export const mobileUi: PlatformUi = {
  alert: (title, message) => {
    enqueue({ kind: "alert", title, message: message ?? "", resolve: () => undefined });
  },
  confirm: (message) =>
    new Promise<boolean>((resolve) => {
      enqueue({ kind: "confirm", title: t("请确认"), message, resolve });
    }),
  prompt: (message, defaultValue) =>
    new Promise<string | null>((resolve) => {
      enqueue({ kind: "prompt", title: t("请输入"), message, defaultValue: defaultValue ?? "", resolve });
    }),
  promptPassword: (message) =>
    new Promise<string | null>((resolve) => {
      enqueue({
        kind: "prompt",
        title: t("请输入"),
        message,
        defaultValue: "",
        password: true,
        resolve,
      });
    }),
};

/** 放在应用根部，渲染 mobileUi 发起的对话框 */
export function DialogHost() {
  const [current, setCurrent] = useState<DialogRequest | null>(null);
  const [draft, setDraft] = useState("");

  useEffect(() => {
    showNext = () => {
      setCurrent((active) => {
        if (active) return active;
        const next = queue.shift() ?? null;
        if (next?.kind === "prompt") setDraft(next.defaultValue);
        return next;
      });
    };
    showNext();
    return () => {
      showNext = null;
    };
  }, []);

  function close(done: (request: DialogRequest) => void) {
    if (!current) return;
    done(current);
    setCurrent(null);
    setTimeout(() => showNext?.(), 0);
  }

  if (!current) return null;
  return (
    <Modal transparent animationType="fade" visible onRequestClose={() => close(cancelRequest)}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>{current.title}</Text>
          {current.message ? <Text style={styles.message}>{current.message}</Text> : null}
          {current.kind === "prompt" ? (
            <TextInput
              style={styles.input}
              value={draft}
              onChangeText={setDraft}
              autoFocus
              secureTextEntry={Boolean(current.password)}
              autoCapitalize="none"
              autoCorrect={false}
            />
          ) : null}
          <View style={styles.actions}>
            {current.kind !== "alert" ? (
              <Pressable style={styles.ghost} onPress={() => close(cancelRequest)}>
                <Text style={styles.ghostText}>{t("取消")}</Text>
              </Pressable>
            ) : null}
            <Pressable
              style={styles.primary}
              onPress={() =>
                close((request) => {
                  if (request.kind === "prompt") request.resolve(draft);
                  else if (request.kind === "confirm") request.resolve(true);
                  else request.resolve();
                })
              }
            >
              <Text style={styles.primaryText}>{t("确定")}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function cancelRequest(request: DialogRequest) {
  if (request.kind === "prompt") request.resolve(null);
  else if (request.kind === "confirm") request.resolve(false);
  else request.resolve();
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.4)",
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  card: { width: "100%", maxWidth: 420, backgroundColor: "white", borderRadius: 14, padding: 18, gap: 12 },
  title: { fontSize: 16, fontWeight: "700", color: "#1c2430" },
  message: { fontSize: 14, color: "#3a4756", lineHeight: 20 },
  input: {
    borderWidth: 1,
    borderColor: "#d5dbe3",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 10 },
  ghost: { backgroundColor: "#eef2f6", borderRadius: 10, paddingHorizontal: 16, paddingVertical: 10 },
  ghostText: { color: "#1f3b57", fontWeight: "600" },
  primary: { backgroundColor: "#1f3b57", borderRadius: 10, paddingHorizontal: 16, paddingVertical: 10 },
  primaryText: { color: "white", fontWeight: "600" },
});
