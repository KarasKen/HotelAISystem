import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { ErrorReasonCode } from "@hotel/domain";
import { PrismaService } from "../../prisma/prisma.service";
import type { DbClient } from "./transaction";
import { PersistenceError } from "./errors";

export interface IdempotentWriteResult<T> {
  replayed: boolean;
  result: T;
}

@Injectable()
export class IdempotencyRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Execute a write once per (hotelId, operation, key).
   * Duplicate requests return the first stored response body.
   */
  async runOnce<T>(input: {
    hotelId: string;
    operation: string;
    key: string;
    execute: (tx: Prisma.TransactionClient) => Promise<T>;
    serialize: (result: T) => Prisma.InputJsonValue;
    deserialize: (body: Prisma.JsonValue) => T;
    db?: DbClient;
  }): Promise<IdempotentWriteResult<T>> {
    const db = input.db ?? this.prisma;

    const existing = await db.idempotencyKey.findUnique({
      where: {
        hotelId_operation_key: {
          hotelId: input.hotelId,
          operation: input.operation,
          key: input.key,
        },
      },
    });

    if (existing?.responseBody !== null && existing?.responseBody !== undefined) {
      return {
        replayed: true,
        result: input.deserialize(existing.responseBody),
      };
    }

    if (existing) {
      throw new PersistenceError(
        ErrorReasonCode.IDEMPOTENCY_REPLAY,
        "Idempotency key is reserved but has no stored response yet",
        { hotel_id: input.hotelId, operation: input.operation, key: input.key },
      );
    }

    const run = async (tx: Prisma.TransactionClient) => {
      try {
        await tx.idempotencyKey.create({
          data: {
            hotelId: input.hotelId,
            operation: input.operation,
            key: input.key,
          },
        });
      } catch (error) {
        const raced = await tx.idempotencyKey.findUnique({
          where: {
            hotelId_operation_key: {
              hotelId: input.hotelId,
              operation: input.operation,
              key: input.key,
            },
          },
        });
        if (raced?.responseBody !== null && raced?.responseBody !== undefined) {
          return {
            replayed: true as const,
            result: input.deserialize(raced.responseBody),
          };
        }
        throw error;
      }

      const result = await input.execute(tx);
      const body = input.serialize(result);
      await tx.idempotencyKey.update({
        where: {
          hotelId_operation_key: {
            hotelId: input.hotelId,
            operation: input.operation,
            key: input.key,
          },
        },
        data: {
          responseBody: body,
          responseHash: hashJson(body),
        },
      });
      return { replayed: false as const, result };
    };

    if (input.db) {
      return run(input.db as Prisma.TransactionClient);
    }

    return this.prisma.$transaction((tx) => run(tx));
  }
}

function hashJson(value: Prisma.InputJsonValue): string {
  const text = JSON.stringify(value);
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) | 0;
  }
  return `h${(hash >>> 0).toString(16)}`;
}
