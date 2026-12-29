# @hotel/client-core

网页（`apps/portal-web`）与移动端（`apps/mobile`）**共用的客户端业务逻辑**。前端只负责 UI 布局与渲染。

源码直连包：`main/types` 指向 `src/index.ts`，无构建；Vite / Metro / tsc 直接消费源码。
只写 `.ts`（hook、纯函数、类型），不写 JSX。

## 目录

| 路径 | 内容 |
| --- | --- |
| `src/platform.ts` | `PlatformAdapter`（弹窗 / 偏好存储 / 剪贴板）与浏览器实现 |
| `src/session.ts` | 统一 `Session`、`SessionStore`（登录态唯一真相源） |
| `src/client.ts` | `createHotelClient`、`HotelClientProvider`、`useApi`、`usePlatform`、`useSessionState` |
| `src/auth.ts` | `useLoginForm`、`useAppShell`、`pageBlocks`（登录 / 快速登录 / 导航 / 页面路由规则） |
| `src/labels.ts` | 角色/状态/服务文案、导航、`usesWeChatShell` 等纯函数 |
| `src/voice/` | 共享语音引擎（ASR / TTS / 麦克风），环境差异用 `configureVoiceEnv` 注入 |
| `src/ai/` | AI 路由与对客 / 播报 AI 的 hook |
| `src/chat/` | 微信式聊天工作台 hook |
| `src/pages/org/` | 组织与账号管理 hook |
| `src/pages/misc/` | 设置 / 首页 / 房间 / 财务 / LLM / 审计 / 任务等 hook |

## 各端如何接入

每个端只有一个「平台接线」文件 `src/client.ts`：创建 `SessionStore`（存储 key）、`PlatformAdapter`（弹窗实现）、
`configureVoiceEnv`（语音 Socket 源）和 `createHotelClient`，在 `App` 根部用 `HotelClientProvider` 包住。

## 规则

见仓库 `.cursor/rules/frontend-logic-in-core.mdc`。
