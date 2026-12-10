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

## 大模型（火山 / DeepSeek）

系统默认使用本地 Mock。系统管理员（`system_admin` / `ops_admin`）可在管理后台「llm」页或 API 配置：

- `GET/PUT /v1/system/llm-providers`
- `PUT /v1/system/llm-providers/volcano` — `api_key`、`model`（方舟接入点 `ep-...`）、`base_url`
- `PUT /v1/system/llm-providers/deepseek` — `api_key`、`model`（如 `deepseek-chat`）
- `POST /v1/system/llm-providers/:provider/default` — 设为默认
- `POST /v1/system/llm-providers/:provider/test` — 探测调用

也可在 `.env` 用 `VOLCANO_*` / `DEEPSEEK_*` 做引导（见 `.env.example`）；API 配置优先写入数据库（密钥加密存储，响应只回掩码）。
