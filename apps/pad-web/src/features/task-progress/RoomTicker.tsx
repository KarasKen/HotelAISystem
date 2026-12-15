import { useEffect, useState } from "react";

export type RoomNotice = {
  id: string;
  kind: "service" | "hotel";
  text: string;
};

export function RoomTicker(props: { notices: RoomNotice[] }) {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (props.notices.length <= 1) {
      setIndex(0);
      return;
    }
    const timer = window.setInterval(() => {
      setIndex((current) => (current + 1) % props.notices.length);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [props.notices.length]);

  const current = props.notices[index] ?? props.notices[0];
  if (!current) return null;

  return (
    <div className={`pad-ticker pad-ticker-${current.kind}`} role="status">
      <span className="pad-ticker-label">{current.kind === "service" ? "本房服务" : "酒店公告"}</span>
      <span className="pad-ticker-text">{current.text}</span>
      {props.notices.length > 1 ? (
        <span className="pad-ticker-count">
          {index + 1}/{props.notices.length}
        </span>
      ) : null}
    </div>
  );
}
