import { useState } from "react";
import { SafeAreaView, StatusBar } from "react-native";
import { BindingScreen } from "./src/features/binding/BindingScreen";
import { RemoteChatScreen } from "./src/features/chat/RemoteChatScreen";

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [page, setPage] = useState<"bind" | "chat">("bind");

  return (
    <SafeAreaView>
      <StatusBar />
      {page === "bind" || !token ? (
        <BindingScreen
          storeToken={async (t) => setToken(t)}
          consume={async () => ({ restricted_token: "demo" })}
          onBound={() => setPage("chat")}
        />
      ) : (
        <RemoteChatScreen
          bindingValid={Boolean(token)}
          onRebind={() => {
            setToken(null);
            setPage("bind");
          }}
          onUnbind={async () => {
            setToken(null);
            setPage("bind");
          }}
          onSend={() => undefined}
        />
      )}
    </SafeAreaView>
  );
}
