import { useState } from "react";
import { SafeAreaView, StatusBar } from "react-native";
import { RootNav, type StaffPage } from "./src/navigation/RootNav";
import { TaskPanel } from "./src/features/tasks/TaskPanel";
import { StaffChat } from "./src/features/chat/StaffChat";

export default function App() {
  const [page, setPage] = useState<StaffPage>("tasks");
  const [filter, setFilter] = useState<"pending" | "in_service" | "overtime" | "mine">("pending");

  return (
    <SafeAreaView>
      <StatusBar />
      <RootNav
        page={page}
        onChange={setPage}
        tasks={
          <TaskPanel
            filter={filter}
            onFilter={setFilter}
            onAction={() => undefined}
          />
        }
        chat={
          <StaffChat
            conversations={[
              { id: "ai1", title: "Room AI", unread: 1, canSend: false, isAi: true },
              { id: "s1", title: "同事", unread: 0, canSend: true, isAi: false },
            ]}
            onSend={async () => undefined}
          />
        }
      />
    </SafeAreaView>
  );
}
