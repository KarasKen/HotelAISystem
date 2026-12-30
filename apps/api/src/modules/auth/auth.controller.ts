import { Body, Controller, Get, Header, HttpCode, Post, Query, Req, Res, UseGuards } from "@nestjs/common";
import type { Response } from "express";
import type { AuthPrincipal } from "@hotel/contracts";
import { ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../common/persistence/errors";
import { AuthService } from "./auth.service";
import { VerificationService } from "./verification.service";
import { AuthGuard, type AuthedRequest } from "./auth.guard";
import { CurrentPrincipal } from "./current-principal.decorator";

@Controller("v1/auth")
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly verification: VerificationService,
  ) {}

  @Post("login")
  @HttpCode(200)
  login(@Body() body: unknown) {
    return this.auth.login(body);
  }

  @Get("quick-board")
  @Header("Cache-Control", "no-store")
  quickBoard(@Res() res: Response) {
    res.type("html").send(`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>jd01 酒店账号</title>
  <style>
    body { margin: 0; background: #d5dbe3; color: #1c2430; font-family: "Segoe UI", "Microsoft YaHei", sans-serif; }
    header { position: sticky; top: 0; z-index: 2; padding: 12px 16px; background: #1f2a36; color: white; }
    header h1 { margin: 0; font-size: 18px; }
    header p { margin: 4px 0 0; color: #d5deea; font-size: 13px; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(640px, 1fr)); gap: 14px; padding: 14px; }
    .tile { background: white; border-radius: 12px; overflow: hidden; min-height: 760px; display: flex; flex-direction: column; box-shadow: 0 8px 20px rgba(20, 32, 48, 0.12); }
    .tile h2 { margin: 0; padding: 10px 14px; font-size: 14px; background: #243140; color: white; font-weight: 600; }
    iframe { border: 0; width: 100%; flex: 1; min-height: 700px; background: #f4f6f8; }
    .error { padding: 24px; }
    @media (max-width: 1400px) { .grid { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  <header>
    <h1 id="heading">酒店账号测试</h1>
    <p id="summary">正在登录这个酒店的账号…</p>
  </header>
  <main id="board" class="grid"></main>
  <script>
    const roleLabel = {
      hotel_owner: "酒店老板",
      hotel_vp: "副总",
      branch_admin: "酒店经理",
      front_desk: "前台",
      staff: "服务员",
      ai: "AI",
    };
    const aiKindLabel = { room: "客房 AI", front_desk: "前台 AI", broadcast: "播报 AI" };
    const params = new URLSearchParams(location.search);
    const owner = params.get("owner_login") || "jd01@qq.com";
    const group = params.get("group") || "all";
    const groupLabel = group === "human" ? "真人账号" : group === "ai" ? "AI 账号" : "全部账号";
    const board = document.getElementById("board");
    const summary = document.getElementById("summary");
    const heading = document.getElementById("heading");
    heading.textContent = groupLabel + "测试";
    fetch("/v1/auth/quick-accounts?owner_login=" + encodeURIComponent(owner))
      .then((res) => { if (!res.ok) throw new Error("账号列表读取失败"); return res.json(); })
      .then((data) => {
        const accounts = (data.accounts || []).filter((account) => {
          if (group === "human") return account.role !== "ai";
          if (group === "ai") return account.role === "ai";
          return true;
        });
        summary.textContent = owner + " 下 " + groupLabel + " 共 " + accounts.length + " 个，已在本窗口平铺。";
        document.title = owner + " " + groupLabel;
        if (accounts.length === 0) {
          const box = document.createElement("p");
          box.className = "error";
          box.textContent = "这个分组下没有可登录账号。";
          board.appendChild(box);
          return;
        }
        for (const account of accounts) {
          const tile = document.createElement("section");
          tile.className = "tile";
          const title = document.createElement("h2");
          const roleText = account.role === "ai"
            ? (aiKindLabel[account.ai_kind] || "AI")
            : (roleLabel[account.role] || account.role);
          title.textContent = account.display_name + " · " + roleText + " · " + account.login_name;
          const frame = document.createElement("iframe");
          frame.title = account.display_name + " " + account.login_name;
          // 统一 App（8081）手机排版；麦克风交给 iframe + 快速登录浏览器预授权。
          // 用 127.0.0.1 不用 localhost：重启后 localhost 常走 ::1 / 代理，iframe 会一直转圈。
          frame.allow = "microphone; autoplay; clipboard-write";
          frame.src = "http://127.0.0.1:8081/?quick_account=" + encodeURIComponent(account.account_id) + "&quick_view=settings&_=" + Date.now();
          tile.appendChild(title);
          tile.appendChild(frame);
          board.appendChild(tile);
        }
      })
      .catch((err) => {
        summary.textContent = "打开失败";
        const box = document.createElement("p");
        box.className = "error";
        box.textContent = err instanceof Error ? err.message : "打开失败";
        board.appendChild(box);
      });
  </script>
</body>
</html>`);
  }

  @Get("quick-accounts")
  quickAccounts(@Query("owner_login") ownerLogin: string, @Req() req: { socket?: { remoteAddress?: string }; ip?: string }) {
    return this.auth.listQuickAccounts(ownerLogin ?? "", req.socket?.remoteAddress ?? req.ip);
  }

  @Post("quick-login")
  @HttpCode(200)
  quickLogin(@Body() body: { account_id?: string }, @Req() req: { socket?: { remoteAddress?: string }; ip?: string }) {
    return this.auth.quickLogin(body?.account_id, req.socket?.remoteAddress ?? req.ip);
  }

  @Post("register")
  @HttpCode(201)
  register(@Body() body: unknown) {
    return this.auth.register(body);
  }

  @Post("verification/send")
  @HttpCode(200)
  sendVerification(@Body() body: unknown) {
    if (body && typeof body === "object" && "purpose" in body && (body as { purpose?: unknown }).purpose === "bind") {
      throw new PersistenceError(ErrorReasonCode.FORBIDDEN, "绑定验证码请登录后再发送");
    }
    return this.verification.send(body);
  }

  @Get("contacts")
  @UseGuards(AuthGuard)
  contacts(@CurrentPrincipal() principal: AuthPrincipal) {
    return this.auth.contacts(principal.account_id);
  }

  @Post("bind/send")
  @HttpCode(200)
  @UseGuards(AuthGuard)
  sendBindCode(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: unknown) {
    return this.auth.sendBindCode(principal.account_id, body);
  }

  @Post("bind/email")
  @HttpCode(200)
  @UseGuards(AuthGuard)
  bindEmail(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: unknown) {
    return this.auth.bindEmail(principal.account_id, body);
  }

  @Post("bind/phone")
  @HttpCode(200)
  @UseGuards(AuthGuard)
  bindPhone(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: unknown) {
    return this.auth.bindPhone(principal.account_id, body);
  }

  @Post("login-otp")
  @HttpCode(200)
  loginOtp(@Body() body: unknown) {
    return this.auth.loginOtp(body);
  }

  @Post("recover/start")
  @HttpCode(200)
  recoverStart(@Body() body: unknown) {
    return this.auth.recoverStart(body);
  }

  @Post("recover/confirm")
  @HttpCode(200)
  recoverConfirm(@Body() body: unknown) {
    return this.auth.recoverConfirm(body);
  }

  @Post("refresh")
  @HttpCode(200)
  refresh(@Body() body: unknown) {
    return this.auth.refresh(body);
  }

  @Post("logout")
  @HttpCode(204)
  @UseGuards(AuthGuard)
  async logout(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: { refresh_token?: string }) {
    await this.auth.logout(principal.account_id, body?.refresh_token);
  }

  @Post("verify-password")
  @HttpCode(200)
  @UseGuards(AuthGuard)
  verifyPassword(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: unknown) {
    return this.auth.verifyPassword(principal.account_id, body);
  }

  @Post("change-password")
  @HttpCode(200)
  @UseGuards(AuthGuard)
  changePassword(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: unknown) {
    return this.auth.changePassword(principal.account_id, body);
  }

  @Post("revoke-all")
  @HttpCode(204)
  @UseGuards(AuthGuard)
  async revokeAll(@CurrentPrincipal() principal: AuthPrincipal) {
    await this.auth.revokeAllSessions(principal.account_id);
  }

  @Post("presence")
  @HttpCode(200)
  @UseGuards(AuthGuard)
  presence(@CurrentPrincipal() principal: AuthPrincipal) {
    return this.auth.touchPresence(principal.account_id);
  }

  @Post("me")
  @HttpCode(200)
  @UseGuards(AuthGuard)
  async me(@CurrentPrincipal() principal: AuthPrincipal, @Req() _req: AuthedRequest) {
    const account = await this.auth.me(principal.account_id);
    return { principal, ui_locale: account.ui_locale };
  }

  @Post("ui-locale")
  @HttpCode(200)
  @UseGuards(AuthGuard)
  setUiLocale(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: unknown) {
    return this.auth.setUiLocale(principal.account_id, body);
  }
}
