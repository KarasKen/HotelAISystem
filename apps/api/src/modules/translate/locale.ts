import { AsyncLocalStorage } from "node:async_hooks";
import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from "@nestjs/common";
import { Observable } from "rxjs";

/** 与前端 LOCALES 一致 */
export const UI_LOCALES = [
  "en",
  "zh-CN",
  "zh-TW",
  "ja",
  "ko",
  "th",
  "vi",
  "id",
  "es",
  "fr",
  "de",
  "it",
  "pt",
  "ru",
] as const;
export type UiLocale = (typeof UI_LOCALES)[number];

const store = new AsyncLocalStorage<UiLocale>();

export function normalizeLocale(raw: unknown): UiLocale | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  return (UI_LOCALES as readonly string[]).includes(value) ? (value as UiLocale) : null;
}

/** 当前请求的界面语言；客户端没带 X-Hotel-Locale 时为 null（不翻译） */
export function currentUiLocale(): UiLocale | null {
  return store.getStore() ?? null;
}

/** 读请求头 X-Hotel-Locale，放进本次请求的异步上下文 */
@Injectable()
export class LocaleInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<{ headers?: Record<string, unknown> }>();
    const locale = normalizeLocale(req.headers?.["x-hotel-locale"]);
    if (!locale) return next.handle();
    return new Observable((subscriber) => {
      store.run(locale, () => {
        next.handle().subscribe(subscriber);
      });
    });
  }
}
