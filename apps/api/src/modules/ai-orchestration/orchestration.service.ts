import { Injectable } from "@nestjs/common";
import type { AuthPrincipal } from "@hotel/contracts";
import { IntentPipeline } from "./intent.pipeline";
import { KnowledgeAnswerService } from "./knowledge-answer/knowledge-answer.service";
import { SafetyService } from "./safety/safety.service";
import { TaskDraftService } from "./task-draft/task-draft.service";

@Injectable()
export class OrchestrationService {
  constructor(
    private readonly safety: SafetyService,
    private readonly intent: IntentPipeline,
    private readonly knowledgeAnswer: KnowledgeAnswerService,
    private readonly drafts: TaskDraftService,
  ) {}

  /**
   * Single turn orchestration entry: safety → intent → consult/draft.
   */
  async handleTurn(
    actor: AuthPrincipal,
    input: {
      hotel_id: string;
      branch_id: string;
      text: string;
      conversation_id?: string;
      message_id?: string;
      prior_slots?: Record<string, unknown>;
      hotel_handoff_script?: string;
    },
  ) {
    const safety = this.safety.evaluate({
      text: input.text,
      hotel_handoff_script: input.hotel_handoff_script,
    });
    if (safety.hit) {
      await this.safety.recordHandoff(actor, {
        hotel_id: input.hotel_id,
        branch_id: input.branch_id,
        conversation_id: input.conversation_id,
        flags: safety.flags,
        text: input.text,
      });
      return {
        stage: "safety_handoff" as const,
        safety,
        intent: null,
        draft: null,
        knowledge: null,
      };
    }

    const intent = await this.intent.recognize({
      hotel_id: input.hotel_id,
      text: input.text,
      prior_slots: input.prior_slots,
    });

    if (intent.risk_flags.length) {
      const risk = this.safety.evaluate({
        text: input.text,
        model_risk_flags: intent.risk_flags,
        hotel_handoff_script: input.hotel_handoff_script,
      });
      if (risk.hit) {
        await this.safety.recordHandoff(actor, {
          hotel_id: input.hotel_id,
          branch_id: input.branch_id,
          conversation_id: input.conversation_id,
          flags: risk.flags,
          text: input.text,
        });
        return {
          stage: "safety_handoff" as const,
          safety: risk,
          intent,
          draft: null,
          knowledge: null,
        };
      }
    }

    if (intent.intent === "consult" || intent.next_action === "answer") {
      const knowledge = await this.knowledgeAnswer.answer({
        hotel_id: input.hotel_id,
        query: input.text,
      });
      return {
        stage: "consult" as const,
        safety: { hit: false },
        intent,
        draft: null,
        knowledge,
      };
    }

    if (
      intent.service_code &&
      (intent.next_action === "confirm_task" || intent.next_action === "create_task") &&
      intent.missing_slots.length === 0
    ) {
      const draft = await this.drafts.createDraft({
        hotel_id: input.hotel_id,
        branch_id: input.branch_id,
        service_code: intent.service_code,
        slots: intent.slots,
        conversation_id: input.conversation_id,
        message_id: input.message_id,
      });
      if (intent.next_action === "create_task") {
        const confirmed = await this.drafts.confirm(actor, draft.id);
        return {
          stage: "task_draft" as const,
          safety: { hit: false },
          intent,
          draft: confirmed.draft,
          task_id: confirmed.task_id,
          knowledge: null,
        };
      }
      return {
        stage: "task_draft" as const,
        safety: { hit: false },
        intent,
        draft,
        knowledge: null,
      };
    }

    return {
      stage: "clarify" as const,
      safety: { hit: false },
      intent,
      draft: null,
      knowledge: null,
    };
  }
}
