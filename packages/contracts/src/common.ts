import { z } from "zod";

/** Non-empty opaque ID string (transport). Display names live in separate fields. */
export const idSchema = z.string().min(1).max(128);

/** ISO 8601 datetime (Zod datetime requires offset). */
export const isoDateTimeSchema = z.string().datetime({ offset: true });

export const paginationQuerySchema = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type PaginationQuery = z.infer<typeof paginationQuerySchema>;
