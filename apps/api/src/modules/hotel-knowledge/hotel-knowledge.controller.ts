import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentPrincipal } from "../auth/current-principal.decorator";
import { HotelKnowledgeService } from "./hotel-knowledge.service";

/** 本店信息知识库：老板 / 副总 / 经理分层，整理成知识图谱后给 AI 用 */
@Controller("v1/hotel-knowledge")
@UseGuards(AuthGuard)
export class HotelKnowledgeController {
  constructor(private readonly knowledge: HotelKnowledgeService) {}

  @Get()
  list(@CurrentPrincipal() principal: AuthPrincipal, @Query("branch_id") branchId?: string) {
    return this.knowledge.list(principal, branchId || null);
  }

  @Post()
  ingest(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body()
    body: {
      mode?: string;
      branch_id?: string;
      text?: string;
      file_name?: string;
      file_data_url?: string;
      url?: string;
    },
  ) {
    return this.knowledge.ingest(principal, body ?? {});
  }

  @Get("sources/:id")
  readSource(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.knowledge.readSource(principal, id);
  }

  @Delete("sources/:id")
  removeSource(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.knowledge.removeSource(principal, id);
  }

  @Delete("facts/:id")
  removeFact(@CurrentPrincipal() principal: AuthPrincipal, @Param("id") id: string) {
    return this.knowledge.removeFact(principal, id);
  }
}
