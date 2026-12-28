/**
 * 语音引擎的环境差异（各端代理能力不同）：
 * - 网页：Socket.IO 走当前页同源（Vite 代理 ws）
 * - Expo：直连 API（Metro 代理不转发 ws upgrade）
 * 其余语音逻辑全端共用，见 engine.ts。
 */
export type VoiceEnv = {
  socketOrigin: () => string;
  /** HTTP 辅助接口（整段 TTS 等）的根；空串则回退 socketOrigin */
  httpBase: () => string;
  /** 能读流式响应体的 fetch；不传用全局 fetch */
  streamFetch?: typeof fetch;
};

let current: VoiceEnv = {
  socketOrigin: () => "",
  httpBase: () => "",
};

export function configureVoiceEnv(next: VoiceEnv): void {
  current = next;
}

export function getVoiceEnv(): VoiceEnv {
  return current;
}
