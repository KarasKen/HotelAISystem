import { useMemo, useRef, useState } from "react";
import type { SpeechProvider } from "./SpeechProvider";
import { TextOnlySpeechProvider } from "./SpeechProvider";

export interface FrontdeskAlert {
  event_id: string;
  task_id: string;
  title: string;
  priority: "normal" | "high";
  sanitized_body: string;
}

export function AlertPanel(props: {
  alerts: FrontdeskAlert[];
  disconnected?: boolean;
  speech?: SpeechProvider;
  onAck: (eventId: string) => void;
  onOpenWorkbench: () => void;
}) {
  const speech = props.speech ?? new TextOnlySpeechProvider();
  const seen = useRef(new Set<string>());
  const [muted, setMuted] = useState(false);

  const visible = useMemo(() => {
    return props.alerts.filter((a) => {
      const key = `${a.task_id}:${a.event_id}`;
      if (seen.current.has(key)) return false;
      return true;
    });
  }, [props.alerts]);

  return (
    <section>
      <h2>前台提醒</h2>
      {props.disconnected && <p>实时断线提示</p>}
      <label>
        <input type="checkbox" checked={muted} onChange={(e) => setMuted(e.target.checked)} />
        免打扰（高优先级异常仍保留）
      </label>
      <ul>
        {visible.map((a) => {
          const suppress = muted && a.priority !== "high";
          if (!suppress) {
            const key = `${a.task_id}:${a.event_id}`;
            if (!seen.current.has(key)) {
              seen.current.add(key);
              void speech.speak(a.title);
            }
          }
          return (
            <li key={a.event_id}>
              <strong>{a.title}</strong>
              <p>{a.sanitized_body}</p>
              <button type="button" onClick={() => props.onAck(a.event_id)}>已知</button>
              <button
                type="button"
                onClick={() => {
                  // Jump requires re-auth at workbench boundary.
                  props.onOpenWorkbench();
                }}
              >
                打开工作台（需再次鉴权）
              </button>
            </li>
          );
        })}
      </ul>
      <p>静音不会修改任务状态。</p>
    </section>
  );
}
