# HotelAISystem

智能酒店服务平台 monorepo。

所有角色使用同一个网页入口和同一个移动端 App。登录后按身份显示对应权限页面。网页使用侧栏排版，App 使用底部导航排版。

## 统一入口

| 入口 | 说明 |
| --- | --- |
| 网站 | `http://localhost:3000`（API 同时提供网页和接口） |
| 统一 App | `@hotel/mobile`，直连同一服务器地址 |
| 平台工作台 | `@hotel/admin-web`，给系统管理员和运营人员：`http://localhost:5173` |
| `@hotel/api` | NestJS API（Prisma + PostgreSQL） |

开发时先启动门户，再启动 API。浏览器打开 `http://localhost:3000`。

## 其他应用

旧的分端入口仍保留，便于对照：管理后台、客房 Pad、前台屏、服务员 App、旅客 App。日常使用走统一入口。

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
pnpm infra:up
pnpm --filter @hotel/api prisma:generate
pnpm --filter @hotel/api prisma:migrate
pnpm --filter @hotel/api prisma:seed
pnpm dev:portal
pnpm dev:api
pnpm dev:mobile
pnpm dev:platform
```

网站地址：http://localhost:3000

统一 App 直连同一服务器。手机上的 `localhost` 指向手机自身，真机调试时把 `EXPO_PUBLIC_API_BASE_URL` 设为电脑的局域网地址，例如 `http://192.168.1.8:3000`。本机也可以打开 http://localhost:8081 查看 App 排版。

实机安装包：双击工作区根目录的 `一键打包.exe`，选择 PC 端、移动端或两端，并填写服务器局域网地址。打发布版用旁边的 `一键打包发布版.exe`，安装包会固定连 `https://karashotel.com`。每次打包会把对应端版本号加一。局域网包在 `Project/dist-packages/` 下新建 `HotelAISystem_年月日_时分秒` 文件夹；发布版包放在 `Project/dist-packages/正式版/` 下同样的时间戳文件夹里，安装包 `HotelAISystem-PC-Setup.exe` 与 `HotelAISystem-mobile.apk` 放在该文件夹里。安卓包会按本次地址重新写入，打完会核对安装包里的地址。发布时填写的版本号必须和安装包内部版本一致。

平台工作台：http://localhost:5173 （系统管理员 / 运营人员登录后可配置火山方舟等大模型）

演示账号：

- 系统管理员 `cpqinan@qq.com` / `cpqinan1113`
- 演示系统管理员 `sys.admin` / `demo-sys`
- 运营 `ops.admin` / `demo-ops`
- 子运营 `ops.sub` / `demo-ops`
- 酒店老板 `owner.ada` / `demo-owner`（登录不用填酒店 ID）
- 分店管理员 `admin.alice` / `demo-admin`，酒店 ID `DEMOHOTEL`
- 服务员 `staff.a` / `demo-staff`，酒店 ID `DEMOHOTEL`
- 客房 AI `ai.a` / `demo-ai`，酒店 ID `DEMOHOTEL`
- 首页注册只创建酒店老板账号。酒店 ID 由系统分配，生成后不能修改，酒店账号只能在「组织与账号」里查看。酒店经理、服务员和 AI 账号由上级生成，登录时填写该酒店 ID。
- 旅客入住码 `DEMO01`

密钥只通过环境变量读取，勿把真实 `.env` 提交进仓库。

## 大模型（火山 / DeepSeek）

系统默认使用本地 Mock。系统管理员（`system_admin` / `ops_admin`）可在统一网页的「大模型」页或 API 配置：

- `GET/PUT /v1/system/llm-providers`
- `PUT /v1/system/llm-providers/volcano` — `api_key`、`endpoint_user` / `endpoint_system_image` / `endpoint_system_video`（方舟 `ep-...`）、`base_url`；`model` 与用户端同步
- `PUT /v1/system/llm-providers/deepseek` — `api_key`、`model`（如 `deepseek-chat`）
- `POST /v1/system/llm-providers/:provider/default` — 设为默认
- `POST /v1/system/llm-providers/:provider/test` — 探测调用

也可在 `.env` 用 `VOLCANO_*` / `DEEPSEEK_*` 做引导（见 `.env.example`）；API 配置优先写入数据库（密钥加密存储，响应只回掩码）。
