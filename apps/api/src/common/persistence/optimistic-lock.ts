import { VersionConflictError } from "./errors";

export interface VersionedUpdateManyResult {
  count: number;
}

/**
 * Optimistic update via updateMany: bump version only when it matches.
 * Throws VersionConflictError (409) when zero rows match.
 */
export async function bumpVersionOrThrow(input: {
  entity: string;
  id: string;
  expectedVersion: number;
  updateMany: (args: {
    where: { id: string; version: number };
    data: Record<string, unknown>;
  }) => Promise<VersionedUpdateManyResult>;
  data: Record<string, unknown>;
}): Promise<void> {
  const result = await input.updateMany({
    where: { id: input.id, version: input.expectedVersion },
    data: {
      ...input.data,
      version: input.expectedVersion + 1,
    },
  });

  if (result.count !== 1) {
    throw new VersionConflictError(input.entity, input.id, input.expectedVersion);
  }
}
