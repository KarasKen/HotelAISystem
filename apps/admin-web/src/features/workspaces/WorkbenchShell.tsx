import { useState } from "react";
import { TaskBoard } from "../workbench/TaskBoard";
import { ChatMode } from "../chat/ChatMode";

export function WorkbenchShell(props: { role: "hotel_owner" | "branch_admin" }) {
  const [mode, setMode] = useState<"chat" | "tasks">("chat");
  const [chatKeep, setChatKeep] = useState(true);
  const [taskKeep, setTaskKeep] = useState(true);
  return (
    <section>
      <nav>
        <button type="button" onClick={() => { setMode("chat"); setChatKeep(true); }}>聊天模式</button>
        <button type="button" onClick={() => { setMode("tasks"); setTaskKeep(true); }}>任务看板</button>
      </nav>
      {mode === "chat" && chatKeep && <ChatMode role={props.role} />}
      {mode === "tasks" && taskKeep && (
        <TaskBoard role={props.role} onAction={() => undefined} />
      )}
    </section>
  );
}
