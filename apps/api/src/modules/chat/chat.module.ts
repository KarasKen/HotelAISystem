import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { AccessControlModule } from "../access-control";
import { AuditModule } from "../audit/audit.module";
import { RealtimeModule } from "../realtime/realtime.module";
import { ChatDirectoryService } from "./directory/chat-directory.service";
import { ChatConversationsService } from "./conversations/chat-conversations.service";
import { ChatMessagesService } from "./messages/chat-messages.service";
import { ChatUnreadService } from "./unread/chat-unread.service";
import { ChatController } from "./chat.controller";
import { ChatInboxService } from "./inbox/chat-inbox.service";
import { VoiceModule } from "../voice/voice.module";

@Module({
  imports: [AuthModule, AccessControlModule, AuditModule, RealtimeModule, VoiceModule],
  controllers: [ChatController],
  providers: [
    ChatDirectoryService,
    ChatConversationsService,
    ChatMessagesService,
    ChatUnreadService,
    ChatInboxService,
  ],
  exports: [
    ChatDirectoryService,
    ChatConversationsService,
    ChatMessagesService,
    ChatUnreadService,
    ChatInboxService,
    RealtimeModule,
  ],
})
export class ChatModule {}
