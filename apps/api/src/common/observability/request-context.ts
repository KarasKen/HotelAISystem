import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

export interface RequestContextStore {
  request_id: string;
  task_id?: string;
  conversation_id?: string;
  hotel_owner_id?: string | null;
  branch_id?: string | null;
  account_id?: string | null;
}

export const requestContext = new AsyncLocalStorage<RequestContextStore>();

export function getRequestId(): string {
  return requestContext.getStore()?.request_id ?? randomUUID();
}

export function withRequestContext<T>(store: RequestContextStore, fn: () => T): T {
  return requestContext.run(store, fn);
}
