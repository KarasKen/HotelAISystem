/**
 * 方舟出站 HTTP。
 * Node 全局 fetch（undici）默认对同 host 复用连接；预热走同一 chat/completions 路径即可。
 * 不另引 undici 包，避免本机锁文件/权限问题。
 */
export function arkFetch(url: string, init?: RequestInit): Promise<Response> {
  return fetch(url, init);
}
