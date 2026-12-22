import type { ReactNode } from "react";
import { Pressable, SafeAreaView, ScrollView, StatusBar, StyleSheet, Text, View } from "react-native";
import { HotelClientProvider, roleLabel, t, useAppShell, useLocale } from "@hotel/client-core";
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

function Shell() {
  const app = useAppShell();
  const locale = useLocale();
  const { session } = app;
  // 对客 AI 说话中途切语言时不能整页重建，否则麦和这一句都会断
  const liveAi = app.shell === "ai" || app.shell === "guest";

  let page: ReactNode;
  if (!session) {
    page = (
      <SafeAreaView style={styles.safe}>
        <StatusBar />
        {app.phase === "quick-logging-in" ? (
          <View style={styles.body}>
            <Text style={styles.hero}>{t("正在登录…")}</Text>
          </View>
        ) : (
          <LoginScreen onEnter={app.enter} initialError={app.quickError} />
        )}
      </SafeAreaView>
    );
  } else if (app.shell === "wechat") {
    page = (
      <SafeAreaView style={styles.safe}>
        <StatusBar />
        <WeChatWorkspace
          session={session}
          initialTab={app.quickView === "settings" ? "settings" : "messages"}
          onLogout={app.logout}
        />
      </SafeAreaView>
    );
  } else if (app.shell === "ai") {
    page = (
      <SafeAreaView style={styles.safe}>
        <StatusBar />
        <AiSurfaceRouter session={session} onLogout={app.logout} />
      </SafeAreaView>
    );
  } else if (app.shell === "guest") {
    page = (
      <SafeAreaView style={styles.safe}>
        <StatusBar />
        <GuestAiSurface session={session} onLogout={app.logout} />
      </SafeAreaView>
    );
  } else {
    page = (
      <SafeAreaView style={styles.safe}>
        <StatusBar />
        <View style={styles.appHeader}>
          <Text style={styles.channelOnDark}>App</Text>
          <Text style={styles.title}>{session.displayName}</Text>
          <Text style={styles.muted}>{roleLabel(session.role)}</Text>
        </View>
        <ScrollView contentContainerStyle={styles.body}>
          <PageBody blocks={app.blocks} session={session} />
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
      </SafeAreaView>
    );
  }

  if (liveAi) return page;
  return <LocaleGate key={locale}>{page}</LocaleGate>;
}

export default function App() {
  return (
    <HotelClientProvider client={hotelClient}>
      <Shell />
      <DialogHost />
    </HotelClientProvider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#f4f1ea" },
  hero: { fontSize: 32, fontWeight: "700", color: "#1f3b57" },
  channelOnDark: { letterSpacing: 1, color: "#d7e3ee", marginBottom: 4 },
  muted: { color: "#5c6b7a" },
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
