import { Body, Controller, Get, Param, Post, Put, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { LlmSettingsService } from "./llm-settings.service";
import { LlmService } from "./llm.service";

@Controller("v1/system/llm-providers")
@UseGuards(AuthGuard)
export class LlmSettingsController {
  constructor(
    private readonly settings: LlmSettingsService,
    private readonly llm: LlmService,
  ) {}

  @Get()
  list(@CurrentPrincipal() principal: AuthPrincipal) {
    return this.settings.list(principal);
  }

  @Get("active")
  async active(@CurrentPrincipal() principal: AuthPrincipal) {
    await this.settings.list(principal); // auth gate
    const runtime = await this.settings.resolveRuntimeProvider();
    return {
      provider: await this.llm.getProviderName(),
      runtime: runtime.name,
    };
  }

  @Get(":provider/usage")
  usage(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("provider") provider: string,
  ) {
    return this.settings.usage(principal, provider);
  }

  @Put(":provider")
  upsert(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("provider") provider: string,
    @Body()
    body: {
      display_name?: string;
      base_url?: string;
      model?: string;
      endpoint_user?: string;
      endpoint_system_image?: string;
      endpoint_system_video?: string;
      api_key?: string;
      speech_api_key?: string;
      enabled?: boolean;
      make_default?: boolean;
      extra?: Record<string, unknown>;
      billing_access_key_id?: string;
      billing_secret_access_key?: string;
    },
  ) {
    return this.settings.upsert(principal, provider, body);
  }

  @Post(":provider/default")
  setDefault(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("provider") provider: string,
  ) {
    return this.settings.setDefault(principal, provider);
  }

  @Post(":provider/test")
  async test(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param("provider") provider: string,
  ) {
    // Temporarily resolve: enable path by upserting nothing then building
    await this.settings.list(principal);
    const before = await this.llm.getProviderName();
    await this.settings.upsert(principal, provider, { enabled: true });
    // Force rebuild with this provider as default for the smoke call
    await this.settings.setDefault(principal, provider);
    try {
      const result = await this.llm.completeIntent([
        { role: "user", content: "请送两瓶水" },
      ]);
      return {
        ok: true,
        provider: await this.llm.getProviderName(),
        sample_intent: result.intent,
        next_action: result.next_action,
      };
    } catch (error) {
      return {
        ok: false,
        provider,
        error: error instanceof Error ? error.message : "test failed",
        previous_provider: before,
      };
    }
  }
}
