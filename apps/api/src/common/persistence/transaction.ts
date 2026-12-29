import type { Prisma, PrismaClient } from "@prisma/client";
import type { PrismaService } from "../../prisma/prisma.service";

export type DbClient = PrismaClient | Prisma.TransactionClient;

/**
 * Run a business write inside a database transaction.
 * Redis locks must never substitute this for final consistency (C004).
 */
export async function withTransaction<T>(
  prisma: PrismaService,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: {
    maxWait?: number;
    timeout?: number;
    isolationLevel?: Prisma.TransactionIsolationLevel;
  },
): Promise<T> {
  return prisma.$transaction(async (tx) => work(tx), {
    maxWait: options?.maxWait ?? 5_000,
    timeout: options?.timeout ?? 15_000,
    isolationLevel: options?.isolationLevel,
  });
}
