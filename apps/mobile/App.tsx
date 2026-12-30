import { useEffect, type ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { HotelClientProvider, roleLabel, t, useAppShell, useConnectionNotice, useLocale } from "@hotel/client-core";
import { AiSurfaceRouter } from "./src/AiSurfaceRouter";
import { hotelClient } from "./src/client";
import { GuestAiSurface } from "./src/GuestAiSurface";
import { LoginScreen } from "./src/LoginScreen";
import { PageBody } from "./src/pages/PageBody";
import { DialogHost } from "./src/platformUi";
import { WeChatWorkspace } from "./src/WeChatWorkspace";

function LocaleGate(props: { children: ReactNode }) {
  return props.children;
}

const ANDROID_TOP_INSET = Platform.OS === "android" ? StatusBar.currentHeight ?? 0 : 0;

function ShellSafeArea(props: { children: ReactNode }) {
  return (
    <SafeAreaView style={[styles.safe, ANDROID_TOP_INSET ? { paddingTop: ANDROID_TOP_INSET } : null]}>
      <StatusBar backgroundColor="#f4f1ea" barStyle="dark-content" />
      <KeyboardAvoidingView
        style={styles.safe}
        behavior={Platform.OS === "ios" ? "padding" : Platform.OS === "android" ? "height" : undefined}
        keyboardVerticalOffset={Platform.OS === "ios" ? 0 : ANDROID_TOP_INSET}
      >
        {props.children}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** 手机浏览器 / Expo Web：键盘弹出时把页面收到可视高度，避免挡住输入栏 */
function useWebVisualViewportFrame() {
  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined" || typeof document === "undefined") return;
    const apply = () => {
      const vv = window.visualViewport;
      const height = Math.round(vv?.height ?? window.innerHeight);
      const top = Math.round(vv?.offsetTop ?? 0);
      const html = document.documentElement;
      html.style.height = `${height}px`;
      document.body.style.height = `${height}px`;
      const root = document.getElementById("root");
      if (root) {
        root.style.height = `${height}px`;
        root.style.transform = top ? `translateY(${top}px)` : "";
      }
    };
    apply();
    const vv = window.visualViewport;
    vv?.addEventListener("resize", apply);
    vv?.addEventListener("scroll", apply);
    window.addEventListener("resize", apply);
    window.addEventListener("focusin", apply);
    window.addEventListener("focusout", apply);
    return () => {
      vv?.removeEventListener("resize", apply);
      vv?.removeEventListener("scroll", apply);
      window.removeEventListener("resize", apply);
      window.removeEventListener("focusin", apply);
      window.removeEventListener("focusout", apply);
    };
  }, []);
}

function UpdateBar({ app }: { app: ReturnType<typeof useAppShell> }) {
  const notice = app.updateNotice;
  if (!notice) return null;
  const text =
    notice.phase === "working"
      ? t("正在下载 {version} 更新…", { version: notice.latest })
      : notice.phase === "failed"
        ? t("更新失败，请稍后重试")
        : t("当前版本 {current}，发现新版本 {version}", { current: notice.current, version: notice.latest });
  const canTap = Boolean(notice.canInstall && notice.phase !== "working");
  return (
    <Pressable
      onPress={canTap ? app.applyUpdate : undefined}
      disabled={!canTap}
      style={notice.force ? styles.updateForce : styles.update}
    >
      <Text style={styles.updateText}>{text}</Text>
      {canTap ? <Text style={styles.updateAction}>{t("立即更新")}</Text> : null}
    </Pressable>
  );
}

function ConnectionBar() {
  const notice = useConnectionNotice();
  if (!notice) return null;
  return (
    <Text style={styles.offline} accessibilityLiveRegion="polite">
      {notice}
    </Text>
  );
}

function Shell() {
  const app = useAppShell();
  const locale = useLocale();
  const { session } = app;
  // 对客 AI 说话中途切语言时不能整页重建，否则麦和这一句都会断
  const liveAi = app.shell === "ai" || app.shell === "guest";

  let page: ReactNode;
  if (!session) {
    page = (
      <ShellSafeArea>
        <ConnectionBar />
        <UpdateBar app={app} />
        {app.phase === "quick-logging-in" ? (
          <View style={styles.body}>
            <Text style={styles.hero}>{t("正在登录…")}</Text>
          </View>
        ) : (
          <LoginScreen onEnter={app.enter} initialError={app.quickError} brandIconUrl={app.brandIconUrl} />
        )}
      </ShellSafeArea>
    );
  } else if (app.shell === "wechat") {
    page = (
      <ShellSafeArea>
        <ConnectionBar />
        <UpdateBar app={app} />
        <WeChatWorkspace
          session={session}
          initialTab={app.quickView === "settings" ? "settings" : "messages"}
          onLogout={app.logout}
        />
      </ShellSafeArea>
    );
  } else if (app.shell === "ai") {
    page = (
      <ShellSafeArea>
        <ConnectionBar />
        <UpdateBar app={app} />
        <AiSurfaceRouter session={session} onLogout={app.logout} />
      </ShellSafeArea>
    );
  } else if (app.shell === "guest") {
    page = (
      <ShellSafeArea>
        <ConnectionBar />
        <UpdateBar app={app} />
        <GuestAiSurface session={session} onLogout={app.logout} />
      </ShellSafeArea>
    );
  } else {
    page = (
      <ShellSafeArea>
        <ConnectionBar />
        <UpdateBar app={app} />
        <View style={styles.appHeader}>
          <Text style={styles.channelOnDark}>App</Text>
          <Text style={styles.title}>{session.displayName}</Text>
          <Text style={styles.muted}>{roleLabel(session.role)}</Text>
        </View>
        <ScrollView contentContainerStyle={styles.body}>
          {app.entitlementReason ? <Text style={styles.error}>{app.entitlementReason}</Text> : null}
          {app.updateNotice?.force ? null : <PageBody blocks={app.blocks} session={session} />}
          <Pressable onPress={app.logout}>
            <Text style={styles.link}>{t("退出登录")}</Text>
          </Pressable>
        </ScrollView>
        <View style={styles.tabs}>
          {app.nav.map((item) => (
            <Pressable key={item.id} style={styles.tab} onPress={() => app.setPage(item.id)}>
              <Text style={[styles.tabText, item.id === app.page ? styles.tabActive : null]}>{item.label}</Text>
            </Pressable>
          ))}
        </View>
      </ShellSafeArea>
    );
  }

  if (liveAi) return page;
  return <LocaleGate key={locale}>{page}</LocaleGate>;
}

export default function App() {
  useWebVisualViewportFrame();
  return (
    <HotelClientProvider client={hotelClient}>
      <Shell />
      <DialogHost />
    </HotelClientProvider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, width: "100%", backgroundColor: "#f4f1ea" },
  hero: { fontSize: 32, fontWeight: "700", color: "#1f3b57" },
  channelOnDark: { letterSpacing: 1, color: "#d7e3ee", marginBottom: 4 },
  muted: { color: "#5c6b7a" },
  error: { color: "#9b2c2c" },
  offline: { backgroundColor: "#8a5a12", color: "white", textAlign: "center", paddingVertical: 6, paddingHorizontal: 12, fontSize: 13 },
  update: {
    backgroundColor: "#1f3b57",
    paddingVertical: 10,
    paddingHorizontal: 12,
    minHeight: 44,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
  },
  updateForce: {
    backgroundColor: "#9b2c2c",
    paddingVertical: 10,
    paddingHorizontal: 12,
    minHeight: 44,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
  },
  updateText: { color: "white", fontSize: 13, flexShrink: 1 },
  updateAction: { color: "white", fontSize: 13, fontWeight: "700" },
  appHeader: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8, backgroundColor: "#1f3b57" },
  title: { color: "white", fontSize: 20, fontWeight: "700" },
  body: { padding: 16, gap: 12, paddingBottom: 24 },
  tabs: {
    flexDirection: "row",
    borderTopWidth: 1,
    borderTopColor: "#e6ebf0",
    backgroundColor: "white",
    paddingBottom: 8,
  },
  tab: { flex: 1, alignItems: "center", paddingVertical: 12 },
  tabText: { color: "#5c6b7a" },
  tabActive: { color: "#1f3b57", fontWeight: "700" },
  link: { color: "#1f3b57", textAlign: "center", marginTop: 8 },
});
