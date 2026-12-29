import { Body, Controller, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { ConversationService } from "./conversation.service";

@Controller("v1/conversations")
@UseGuards(AuthGuard)
export class ConversationController {
  constructor(private readonly conversations: ConversationService) {}

  @Post()
  create(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body()
    body: {
      hotel_owner_id: string;
      hotel_id: string;
      branch_id: string;
      type: string;
      stay_id?: string | null;
      member_account_ids: string[];
      channel?: string;
    },
  ) {
    return this.conversations.createConversation(principal, body);
  }

  @Get(":id")
  get(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.conversations.getConversation(principal, id);
  }

  @Post(":id/messages")
  send(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Body()
    body: {
      client_message_id: string;
      body: string;
      action?: string;
      channel?: string;
      invoke_llm?: boolean;
    },
  ) {
    return this.conversations.sendMessage(principal, {
      conversation_id: id,
      ...body,
    });
  }

  @Get(":id/messages")
  listMessages(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return this.conversations.listMessages(
      principal,
      id,
      cursor,
      limit ? Number(limit) : undefined,
    );
  }
}
