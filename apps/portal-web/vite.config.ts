import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // 共享包 @hotel/client-core 以源码引用，保证与本 App 共用同一份 React
  resolve: { dedupe: ["react", "react-dom"] },
  server: {
    host: true,
    port: 5176,
    strictPort: true,
    proxy: {
      // 语音 NDJSON + SSE 需要流式透传，勿缓冲整包
      "/v1": {
        target: "http://127.0.0.1:3000",
        changeOrigin: true,
        timeout: 0,
        proxyTimeout: 0,
      },
      "/health": "http://127.0.0.1:3000",
      "/metrics": "http://127.0.0.1:3000",
      "/socket.io": { target: "http://127.0.0.1:3000", ws: true },
    },
  },
});
