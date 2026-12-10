# HotelAISystem

智能酒店服务平台 monorepo。

## 应用

| 包名 | 说明 |
| --- | --- |
| `@hotel/api` | NestJS API（Prisma + PostgreSQL） |
| `@hotel/admin-web` | 管理后台（React + Vite） |
| `@hotel/pad-web` | 客房 Pad（React + Vite） |
| `@hotel/frontdesk-web` | 前台工作台（React + Vite） |
| `@hotel/staff-mobile` | 服务员 App（Expo / React Native） |
| `@hotel/guest-mobile` | 旅客 App（Expo / React Native） |

## 共享包

| 包名 | 说明 |
| --- | --- |
| `@hotel/contracts` | 前后端共享接口契约 |
| `@hotel/domain` | 领域类型与不变量 |
| `@hotel/config` | 环境变量 Zod schema |
| `@hotel/ui` | Web 共享 UI 骨架 |

## 本地启动

```bash
cp .env.example .env
pnpm install
pnpm --filter @hotel/config --filter @hotel/contracts --filter @hotel/domain --filter @hotel/ui run build
pnpm infra:up          # PostgreSQL + Redis（需 Docker）
pnpm dev:api           # API :3000
pnpm dev:admin         # 管理后台 :5173
pnpm dev:pad           # Pad :5174
pnpm dev:frontdesk     # 前台 :5175
pnpm dev:staff         # 服务员 App
pnpm dev:guest         # 旅客 App
# 或统一并行：
pnpm dev
```

密钥只通过环境变量读取，勿把真实 `.env` 提交进仓库。
