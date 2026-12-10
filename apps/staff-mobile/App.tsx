import { StatusBar } from "expo-status-bar";
import { StyleSheet, Text, View } from "react-native";
import { loadClientEnv } from "@hotel/config";

const clientEnv = loadClientEnv({
  API_BASE_URL:
    process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://localhost:3000",
});

export function App() {
  return (
    <View style={styles.container}>
      <Text style={styles.brand}>HotelAISystem</Text>
      <Text style={styles.title}>服务员 App</Text>
      <Text style={styles.sub}>骨架已就绪 · API {clientEnv.API_BASE_URL}</Text>
      <StatusBar style="dark" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#E8EEF5",
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  brand: {
    letterSpacing: 2,
    textTransform: "uppercase",
    opacity: 0.7,
    marginBottom: 8,
  },
  title: {
    fontSize: 28,
    fontWeight: "600",
    color: "#1A2330",
    marginBottom: 8,
  },
  sub: {
    color: "#3A4656",
    textAlign: "center",
  },
});
