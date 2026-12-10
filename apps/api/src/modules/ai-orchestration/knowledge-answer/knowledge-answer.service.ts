import { Injectable } from "@nestjs/common";
import { KnowledgeService } from "../../knowledge/knowledge.service";

@Injectable()
export class KnowledgeAnswerService {
  constructor(private readonly knowledge: KnowledgeService) {}

  /**
   * C016: answer only from current hotel published knowledge; no fabricated facts.
   */
  async answer(input: { hotel_id: string; query: string }) {
    const search = await this.knowledge.search({
      hotel_id: input.hotel_id,
      query: input.query,
      limit: 3,
    });

    if (search.miss || !search.items.length) {
      return {
        answered: false as const,
        action: "handoff" as const,
        reply_text: "抱歉，我这边没有可靠资料回答这个问题，已为您转接人工。",
        citations: [] as Array<{ knowledge_id: string; source: string | null }>,
      };
    }

    const top = search.items[0]!;
    // Prompt contract: only use retrieved body — no invented prices/policies.
    const reply = `${top.body}\n\n（来源：${top.source ?? top.topic}）`;

    return {
      answered: true as const,
      action: "answer" as const,
      reply_text: reply,
      citations: search.items.map((item) => ({
        knowledge_id: item.id,
        source: item.source,
        topic: item.topic,
        updated_at: item.updated_at,
      })),
      // Consult does not create tasks by default
      create_task: false as const,
    };
  }
}
