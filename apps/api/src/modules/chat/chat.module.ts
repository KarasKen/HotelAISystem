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

@Module({
  imports: [AuthModule, AccessControlModule, AuditModule, RealtimeModule],
  controllers: [ChatController],
  providers: [
    ChatDirectoryService,
    ChatConversationsService,
    ChatMessagesService,
    ChatUnreadService,
  ],
  exports: [
    ChatDirectoryService,
    ChatConversationsService,
    ChatMessagesService,
    ChatUnreadService,
  ],
})
export class ChatModule {}
