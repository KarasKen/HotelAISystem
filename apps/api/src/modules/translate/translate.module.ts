import { Global, Module } from "@nestjs/common";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { LocaleInterceptor } from "./locale";
import { TranslateService } from "./translate.service";

@Global()
@Module({
  providers: [TranslateService, { provide: APP_INTERCEPTOR, useClass: LocaleInterceptor }],
  exports: [TranslateService],
})
export class TranslateModule {}
