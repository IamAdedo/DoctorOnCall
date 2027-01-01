import {
  syncPullResponseSchema,
  syncPushRequestSchema,
  syncPushResponseSchema,
  type SyncEntityType,
  type SyncOpKind,
  type SyncOperation,
  type SyncOpResult,
  type SyncPullResponse,
  type SyncPushResponse,
} from '@doctoroncall/contracts';
import type { Prisma } from '@doctoroncall/db';
import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

interface EntityRow {
  readonly version: number;
  readonly deleted: boolean;
  readonly data: Record<string, unknown>;
}

function rowOf(row: { version: number; deleted: boolean; data: Prisma.JsonValue }): EntityRow {
  return { version: row.version, deleted: row.deleted, data: asRecord(row.data) };
}

function asRecord(value: Prisma.JsonValue): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Server-side sync engine (FR-SYNC-02..06) against Postgres.
 *
 * Semantics identical to the proven in-memory reference
 * (`@doctoroncall/sync-client` simulation): exactly-once application by opId,
 * optimistic-concurrency conflicts returning the canonical entity, tombstone
 * deletes that stale writes cannot resurrect, and an ordered pull feed.
 * Each push batch applies in a single transaction.
 *
 * Device authentication / organisation resolution (FR-SYNC-01, FR-AUTH-06)
 * is layered on in the identity milestone; the protocol core is independent.
 */
@Injectable()
export class SyncService {
  constructor(private readonly prisma: PrismaService) {}

  async push(rawBody: unknown): Promise<SyncPushResponse> {
    const parsed = syncPushRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'Invalid sync push request',
        issues: parsed.error.issues,
      });
    }
    const { operations } = parsed.data;

    return this.prisma.$transaction(
      async (tx) => {
        const compoundKey = (op: SyncOperation) => ({
          entityType_entityId: { entityType: op.entityType, entityId: op.entityId },
        });

        const snapshotOf = (entity: EntityRow, entityId: string): Record<string, unknown> => {
          if (entity.deleted) {
            return { id: entityId, version: entity.version, deleted: true };
          }
          return {
            id: entityId,
            version: entity.version,
            deleted: false,
            ...entity.data,
          };
        };

        const appendChange = async (
          op: SyncOperation,
          version: number,
          tombstone: boolean,
          payload?: Record<string, unknown>,
        ): Promise<void> => {
          await tx.syncChangeLog.create({
            data: {
              entityType: op.entityType,
              entityId: op.entityId,
              op: op.op,
              version,
              tombstone,
              ...(payload !== undefined
                ? { payload: payload as unknown as Prisma.InputJsonValue }
                : {}),
            },
          });
        };

        const recordResult = async (result: SyncOpResult): Promise<SyncOpResult> => {
          await tx.processedOperation.create({
            data: {
              opId: result.opId,
              result: result as unknown as Prisma.InputJsonValue,
            },
          });
          return result;
        };

        const conflict = (op: SyncOperation, entity: EntityRow): Promise<SyncOpResult> =>
          recordResult({
            opId: op.opId,
            status: 'conflict',
            errorCode: 'VERSION_MISMATCH',
            serverEntity: snapshotOf(entity, op.entityId),
          });

        const rejected = (op: SyncOperation, errorCode: string): Promise<SyncOpResult> =>
          recordResult({ opId: op.opId, status: 'rejected', errorCode });

        const upsertEntity = async (
          op: SyncOperation,
          entity: { version: number; deleted: boolean; data: Record<string, unknown> },
        ): Promise<void> => {
          await tx.syncEntity.upsert({
            where: compoundKey(op),
            create: {
              entityType: op.entityType,
              entityId: op.entityId,
              version: entity.version,
              deleted: entity.deleted,
              data: entity.data as unknown as Prisma.InputJsonValue,
            },
            update: {
              version: entity.version,
              deleted: entity.deleted,
              data: entity.data as unknown as Prisma.InputJsonValue,
            },
          });
        };

        const results: SyncOpResult[] = [];

        for (const op of operations) {
          const alreadyProcessed = await tx.processedOperation.findUnique({
            where: { opId: op.opId },
          });
          if (alreadyProcessed !== null) {
            results.push(alreadyProcessed.result as unknown as SyncOpResult);
            continue;
          }

          const existing = await tx.syncEntity.findUnique({ where: compoundKey(op) });

          switch (op.op) {
            case 'create': {
              if (existing !== null && !existing.deleted) {
                results.push(await conflict(op, rowOf(existing)));
                break;
              }
              const version = (existing?.version ?? 0) + 1;
              const entity = { version, deleted: false, data: { ...op.payload } };
              await upsertEntity(op, entity);
              await appendChange(op, version, false, entity.data);
              results.push(
                await recordResult({
                  opId: op.opId,
                  status: 'applied',
                  serverEntity: snapshotOf(entity, op.entityId),
                }),
              );
              break;
            }
            case 'update':
            case 'action': {
              if (existing === null) {
                results.push(await rejected(op, 'NOT_FOUND'));
              } else if (existing.deleted) {
                results.push(await conflict(op, rowOf(existing)));
              } else if (op.baseVersion !== existing.version) {
                results.push(await conflict(op, rowOf(existing)));
              } else {
                const data = { ...asRecord(existing.data), ...op.payload };
                const version = existing.version + 1;
                await upsertEntity(op, { version, deleted: false, data });
                await appendChange(op, version, false, data);
                results.push(
                  await recordResult({
                    opId: op.opId,
                    status: 'applied',
                    serverEntity: snapshotOf({ version, deleted: false, data }, op.entityId),
                  }),
                );
              }
              break;
            }
            case 'delete': {
              if (existing === null) {
                results.push(await rejected(op, 'NOT_FOUND'));
              } else if (existing.deleted) {
                results.push(await conflict(op, rowOf(existing)));
              } else if (op.baseVersion !== existing.version) {
                results.push(await conflict(op, rowOf(existing)));
              } else {
                const version = existing.version + 1;
                await upsertEntity(op, {
                  version,
                  deleted: true,
                  data: asRecord(existing.data),
                });
                await appendChange(op, version, true);
                results.push(
                  await recordResult({
                    opId: op.opId,
                    status: 'applied',
                    serverEntity: snapshotOf(
                      { version, deleted: true, data: asRecord(existing.data) },
                      op.entityId,
                    ),
                  }),
                );
              }
              break;
            }
          }
        }

        const last = await tx.syncChangeLog.findFirst({
          orderBy: { serverVersion: 'desc' },
        });
        return syncPushResponseSchema.parse({
          results,
          serverCursor: last === null ? 0 : Number(last.serverVersion),
        });
      },
      { timeout: 30_000 },
    );
  }

  async pull(cursor: number, limit: number): Promise<SyncPullResponse> {
    if (!Number.isInteger(cursor) || cursor < 0) {
      throw new BadRequestException(`Invalid cursor: ${cursor}`);
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      throw new BadRequestException(`Invalid limit: ${limit}`);
    }

    const rows = await this.prisma.syncChangeLog.findMany({
      where: { serverVersion: { gt: BigInt(cursor) } },
      orderBy: { serverVersion: 'asc' },
      take: limit + 1,
    });
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);

    return syncPullResponseSchema.parse({
      changes: page.map((row) => ({
        serverVersion: Number(row.serverVersion),
        entityType: row.entityType as SyncEntityType,
        entityId: row.entityId,
        op: row.op as SyncOpKind,
        version: row.version,
        tombstone: row.tombstone,
        ...(row.payload !== null ? { payload: asRecord(row.payload) } : {}),
      })),
      nextCursor: page.length > 0 ? Number(page[page.length - 1]!.serverVersion) : cursor,
      hasMore,
    });
  }
}
