import { Body, Controller, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { ChatDirectoryService } from "./directory/chat-directory.service";
import { ChatConversationsService } from "./conversations/chat-conversations.service";
import { ChatMessagesService } from "./messages/chat-messages.service";
import { ChatUnreadService } from "./unread/chat-unread.service";
import { ChatInboxService } from "./inbox/chat-inbox.service";

@Controller("v1/chat")
@UseGuards(AuthGuard)
export class ChatController {
  constructor(
    private readonly directory: ChatDirectoryService,
    private readonly conversations: ChatConversationsService,
    private readonly messages: ChatMessagesService,
    private readonly unread: ChatUnreadService,
    private readonly inbox: ChatInboxService,
  ) {}

  @Get("inbox")
  listInbox(@CurrentPrincipal() principal: AuthPrincipal) {
    return this.inbox.inbox(principal);
  }

  @Post("direct")
  openDirect(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: { peer_account_id?: string; peer_ai_instance_id?: string },
  ) {
    return this.inbox.openDirect(principal, body);
  }

  @Get("conversations/:id/context")
  conversationContext(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.inbox.context(principal, id);
  }

  @Get("contacts")
  contacts(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Query() query: { hotel_id?: string; branch_id?: string },
  ) {
    return this.directory.listContacts(principal, query);
  }

  @Get("conversations")
  listConversations(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Query() query: { hotel_id?: string; branch_id?: string },
  ) {
    return this.conversations.list(principal, query);
  }

  @Post("conversations")
  createConversation(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body()
    body: {
      hotel_id: string;
      branch_id: string;
      type: string;
      peer_account_id?: string;
      peer_ai_instance_id?: string;
      contact_id?: string;
    },
  ) {
    return this.conversations.createOrReuse(principal, body);
  }

  @Get("conversations/:id/messages")
  listMessages(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Query("cursor") cursor?: string,
    @Query("limit") limit?: string,
  ) {
    return this.conversations.listMessages(principal, id, cursor, limit ? Number(limit) : 50);
  }

  @Post("messages")
  send(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body()
    body: {
      conversation_id: string;
      client_message_id: string;
      body?: string;
      action?: string;
      receiver_account_id?: string;
      voice?: { mime: string; data_base64: string; duration_ms: number };
    },
  ) {
    return this.messages.send(principal, body);
  }

  @Get("voice-media/:id")
  voiceMedia(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.messages.getVoiceMedia(principal, id);
  }

  @Post("messages/:id/translate")
  translateMessage(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.messages.translateMessage(principal, id);
  }

  @Post("voice-media/:id/transcribe")
  transcribeVoice(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Body() body: { pcm_base64?: string; sample_rate?: number },
  ) {
    return this.messages.transcribeVoice(principal, id, body);
  }

  @Post("conversations/:id/read")
  markRead(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("id") id: string,
    @Body() body: { last_read_message_id: string },
  ) {
    return this.unread.markRead(principal, id, body);
  }
}
