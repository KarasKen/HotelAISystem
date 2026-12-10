import { Body, Controller, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { KnowledgeService } from "./knowledge.service";

@Controller("v1/knowledge")
export class KnowledgeController {
  constructor(private readonly knowledge: KnowledgeService) {}

  @Post("entries")
  @UseGuards(AuthGuard)
  create(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body()
    body: {
      hotel_id: string;
      branch_id?: string | null;
      topic: string;
      body: string;
      source?: string;
      valid_from?: string | null;
      valid_to?: string | null;
    },
  ) {
    return this.knowledge.createEntry(principal, body);
  }

  @Post("entries/:id/publish")
  @UseGuards(AuthGuard)
  publish(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.knowledge.publish(principal, id);
  }

  @Get("search")
  search(
    @Query("hotel_id") hotelId: string,
    @Query("q") query: string,
    @Query("limit") limit?: string,
  ) {
    return this.knowledge.search({
      hotel_id: hotelId,
      query: query ?? "",
      limit: limit ? Number(limit) : undefined,
    });
  }
}
