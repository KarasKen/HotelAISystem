import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { AuthPrincipal } from "@hotel/contracts";
import { ErrorReasonCode } from "@hotel/domain";
import { PersistenceError } from "../../../common/persistence/errors";
import { IdempotencyRepository } from "../../../common/persistence/idempotency.repository";
import {
  ServiceCatalogService,
  type ServiceRules,
} from "../../service-catalog/service-catalog.service";

export type TaskDraftStatus = "pending_confirm" | "confirmed" | "cancelled" | "created";

export interface TaskDraft {
  id: string;
  hotel_id: string;
  branch_id: string;
  service_code: string;
  slots: Record<string, unknown>;
  service_snapshot: Record<string, unknown>;
  status: TaskDraftStatus;
  idempotency_key: string;
  conversation_id?: string;
  message_id?: string;
  room_id?: string | null;
  stay_id?: string | null;
  task_id?: string;
  summary: string;
  created_at: string;
  updated_at: string;
}

/**
 * In-memory draft store for C017 scaffold.
 * Persisted Task creation is wired via TaskService in C019.
 */
@Injectable()
export class TaskDraftService {
  private readonly drafts = new Map<string, TaskDraft>();
  private createTaskHandler:
    | ((input: {
        actor: AuthPrincipal;
        draft: TaskDraft;
      }) => Promise<{ task_id: string }>)
    | null = null;

  constructor(
    private readonly catalog: ServiceCatalogService,
    private readonly idempotency: IdempotencyRepository,
  ) {}

  /** C019 registers the real task creator here. */
  registerTaskCreator(
    handler: (input: {
      actor: AuthPrincipal;
      draft: TaskDraft;
    }) => Promise<{ task_id: string }>,
  ) {
    this.createTaskHandler = handler;
  }

  async createDraft(input: {
    hotel_id: string;
    branch_id: string;
    service_code: string;
    slots: Record<string, unknown>;
    conversation_id?: string;
    message_id?: string;
    room_id?: string | null;
    stay_id?: string | null;
  }): Promise<TaskDraft> {
    let snapshot = await this.catalog.getPublishedSnapshot(
      input.hotel_id,
      input.service_code,
    );
    if (!snapshot) {
      // 新开酒店常未配置目录：自动补齐内置服务后再试一次
      await this.catalog.ensurePublishedBuiltins(input.hotel_id, input.branch_id);
      snapshot = await this.catalog.getPublishedSnapshot(
        input.hotel_id,
        input.service_code,
      );
    }
    if (!snapshot) {
      throw new PersistenceError(
        ErrorReasonCode.NOT_FOUND,
        "本酒店尚未发布该服务，请在管理端配置服务目录后再试",
      );
    }
    const rules = (snapshot.rules ?? {}) as unknown as ServiceRules;
    const strategy = rules.confirm_strategy ?? "guest_confirm";

    const now = new Date().toISOString();
    const draft: TaskDraft = {
      id: randomUUID(),
      hotel_id: input.hotel_id,
      branch_id: input.branch_id,
      service_code: input.service_code,
      slots: input.slots,
      service_snapshot: snapshot.snapshot as Record<string, unknown>,
      status: strategy === "none" ? "confirmed" : "pending_confirm",
      idempotency_key: `draft:${randomUUID()}`,
      conversation_id: input.conversation_id,
      message_id: input.message_id,
      room_id: input.room_id ?? null,
      stay_id: input.stay_id ?? null,
      summary: this.summarize(input.service_code, input.slots),
      created_at: now,
      updated_at: now,
    };
    this.drafts.set(draft.id, draft);
    return draft;
  }

  get(id: string) {
    const draft = this.drafts.get(id);
    if (!draft) throw new PersistenceError(ErrorReasonCode.NOT_FOUND, "Draft not found");
    return draft;
  }

  updateSlots(id: string, slots: Record<string, unknown>) {
    const draft = this.get(id);
    if (draft.status !== "pending_confirm") {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "Draft not editable");
    }
    draft.slots = { ...draft.slots, ...slots };
    draft.summary = this.summarize(draft.service_code, draft.slots);
    draft.updated_at = new Date().toISOString();
    return draft;
  }

  cancel(id: string) {
    const draft = this.get(id);
    if (draft.status === "created") {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "Already created — use task actions");
    }
    draft.status = "cancelled";
    draft.updated_at = new Date().toISOString();
    return draft;
  }

  async confirm(actor: AuthPrincipal, id: string) {
    const draft = this.get(id);
    if (draft.status === "cancelled") {
      throw new PersistenceError(ErrorReasonCode.CONFLICT, "Draft cancelled");
    }
    if (draft.status === "created" && draft.task_id) {
      return { draft, task_id: draft.task_id, replayed: true };
    }

    draft.status = "confirmed";
    draft.updated_at = new Date().toISOString();

    if (!this.createTaskHandler) {
      // Until C019 wires TaskService — return confirmed draft only.
      return { draft, task_id: null, replayed: false };
    }

    const result = await this.idempotency.runOnce({
      hotelId: draft.hotel_id,
      operation: "task_create_from_draft",
      key: draft.idempotency_key,
      execute: async () => this.createTaskHandler!({ actor, draft }),
      serialize: (value) => value,
      deserialize: (body) => body as { task_id: string },
    });

    draft.task_id = result.result.task_id;
    draft.status = "created";
    draft.updated_at = new Date().toISOString();
    return { draft, task_id: draft.task_id, replayed: result.replayed };
  }

  private summarize(code: string, slots: Record<string, unknown>) {
    const summary = typeof slots.summary === "string" ? slots.summary.trim() : "";
    const guest = typeof slots.guest_text === "string" ? slots.guest_text.trim() : "";
    if (summary || guest) return summary || guest;
    const parts = Object.entries(slots)
      .filter(([k]) => k !== "guest_text" && k !== "summary")
      .map(([k, v]) => `${k}=${String(v)}`);
    return `服务 ${code}${parts.length ? `（${parts.join(", ")}）` : ""}`;
  }
}
