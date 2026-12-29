import type { ReactNode } from "react";

/** 线框图标（24 格、描边 2），颜色跟随文字色 currentColor */
type IconSize = { size?: number | undefined };

function Svg(props: { children: ReactNode } & IconSize) {
  const size = props.size ?? 22;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {props.children}
    </svg>
  );
}

export function SpeakerIcon(props: { muted?: boolean } & IconSize) {
  return (
    <Svg size={props.size}>
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      {props.muted ? (
        <>
          <line x1="23" y1="9" x2="17" y2="15" />
          <line x1="17" y1="9" x2="23" y2="15" />
        </>
      ) : (
        <>
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
          <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
        </>
      )}
    </Svg>
  );
}

export function MicIcon(props: { off?: boolean } & IconSize) {
  return (
    <Svg size={props.size}>
      <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <line x1="12" y1="19" x2="12" y2="22" />
      <line x1="8" y1="22" x2="16" y2="22" />
      {props.off ? <line x1="3" y1="3" x2="21" y2="21" /> : null}
    </Svg>
  );
}

export function SendIcon(props: IconSize) {
  return (
    <Svg size={props.size}>
      <line x1="22" y1="2" x2="11" y2="13" />
      <polygon points="22 2 15 22 11 13 2 9 22 2" />
    </Svg>
  );
}

export function GlobeIcon(props: IconSize) {
  return (
    <Svg size={props.size}>
      <circle cx="12" cy="12" r="10" />
      <line x1="2" y1="12" x2="22" y2="12" />
      <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
    </Svg>
  );
}
