import { Body, Controller, Get, Param, Post, Query, Res, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import type { Response } from "express";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { OrchestrationService } from "./orchestration.service";
import { TaskDraftService } from "./task-draft/task-draft.service";
import { currentUiLocale } from "../translate/locale";
import { detectSpokenLocale } from "../translate/spoken-locale";
import { TranslateService } from "../translate/translate.service";

type TurnResultLike = {
  intent?: { reply_text?: string } | null;
  safety?: { reply_text?: string } | null;
  knowledge?: { reply_text?: string } | null;
};

type TurnBody = {
  hotel_id: string;
  branch_id: string;
  text: string;
  conversation_id?: string;
  message_id?: string;
  client_message_id?: string;
  prior_slots?: Record<string, unknown>;
  hotel_handoff_script?: string;
  room_id?: string | null;
};

function writeSse(res: Response, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

@Controller("v1/ai")
@UseGuards(AuthGuard)
export class OrchestrationController {
  constructor(
    private readonly orchestration: OrchestrationService,
    private readonly drafts: TaskDraftService,
    private readonly translate: TranslateService,
  ) {}

  /** 固定中文兜底话术翻成客人这句话的语言；看不出语言时才用界面语言 */
  private async localizeTurn<T extends TurnResultLike>(
    principal: AuthPrincipal,
    result: T,
    utterance?: string,
  ): Promise<T> {
    const usage = this.translate.usageFor(principal);
    const uiLocale = currentUiLocale();
    const target = (utterance ? detectSpokenLocale(utterance, uiLocale) : null) ?? uiLocale;
    for (const part of [result.intent, result.safety, result.knowledge]) {
      if (part?.reply_text) part.reply_text = await this.translate.one(part.reply_text, usage, target);
    }
    return result;
  }

  @Post("turns")
  async turn(@CurrentPrincipal() principal: AuthPrincipal, @Body() body: TurnBody) {
    const result = await this.orchestration.handleTurn(principal, body);
    return this.localizeTurn(principal, result as typeof result & TurnResultLike, body.text);
  }

  /**
   * 流式对客回合：先推 reply delta（首包），结束再推完整 turn。
   */
  @Post("turns/stream")
  async turnStream(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: TurnBody,
    @Res() res: Response,
  ) {
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    let lastDelta = "";
    try {
      const result = await this.orchestration.handleTurn(principal, {
        ...body,
        onReplyDelta: (text) => {
          if (!text || text === lastDelta) return;
          lastDelta = text;
          writeSse(res, "delta", { reply_text: text });
        },
      });
      writeSse(
        res,
        "done",
        await this.localizeTurn(principal, result as typeof result & TurnResultLike, body.text),
      );
    } catch (error) {
      writeSse(res, "error", {
        message: error instanceof Error ? error.message : "turn failed",
      });
    } finally {
      res.end();
    }
  }

  /** 经理在 AI 会话中的回复，供对客转述 */
  @Get("staff-replies")
  staffReplies(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Query("after_message_id") afterMessageId?: string,
  ) {
    return this.orchestration.listStaffReplies(principal, afterMessageId ?? null);
  }

  /** 当前住次对客 AI 气泡历史（仅 active，退房后为空） */
  @Get("guest-history")
  guestHistory(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Query("room_id") roomId?: string,
    @Query("stay_id") stayId?: string,
    @Query("limit") limit?: string,
  ) {
    return this.orchestration.listGuestHistory(principal, {
      room_id: roomId ?? null,
      stay_id: stayId ?? null,
      limit: limit ? Number(limit) : 200,
    });
  }

  /** 当前登录 AI 的类型与房间绑定 */
  @Get("me")
  me(@CurrentPrincipal() principal: AuthPrincipal) {
    return this.orchestration.resolveAiProfile(principal);
  }

  @Post("drafts/:id/confirm")
  confirmDraft(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.drafts.confirm(principal, id);
  }

  @Post("drafts/:id/cancel")
  cancelDraft(@Param("id") id: string) {
    return this.drafts.cancel(id);
  }

  @Post("drafts/:id/slots")
  updateSlots(@Param("id") id: string, @Body() body: { slots: Record<string, unknown> }) {
    return this.drafts.updateSlots(id, body.slots);
  }
}
