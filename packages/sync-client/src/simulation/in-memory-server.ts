import type {
  SyncChange,
  SyncOperation,
  SyncOpResult,
  SyncPullResponse,
  SyncPushRequest,
  SyncPushResponse,
} from '@doctoroncall/contracts';
import type { SyncTransport } from '../client.js';
import type { Snapshot } from './local-mirror.js';

/**
 * Reference in-memory server implementing the sync protocol semantics (PRD Section 10) -
 * used by the simulation harness to prove client invariants, and as executable
 * documentation for the real API implementation:
 *
 * - Exactly-once application by opId; replays return the stored result.
 * - Optimistic concurrency: stale baseVersion -> `conflict` with the canonical entity.
 * - Deletes produce tombstone changes and can never be resurrected by stale writes.
 * - Pull returns a gapless, ordered feed (serverVersion 1..N) with pagination.
 */

export interface InMemoryServerStats {
  applied: number;
  conflicts: number;
  rejected: number;
  processedOps: number;
}

interface ServerEntity {
  version: number;
  deleted: boolean;
  data: Record<string, unknown>;
}

function keyOf(entityType: string, entityId: string): string {
  return `${entityType}:${entityId}`;
}

type PullArgs = Parameters<SyncTransport['pull']>[0];

export class InMemorySyncServer implements SyncTransport {
  readonly stats: InMemoryServerStats = { applied: 0, conflicts: 0, rejected: 0, processedOps: 0 };
  private readonly entities = new Map<string, ServerEntity>();
  private readonly changeLog: SyncChange[] = [];
  private readonly processed = new Map<string, SyncOpResult>();

  async push(request: SyncPushRequest): Promise<SyncPushResponse> {
    const results = request.operations.map((op) => this.applyOperation(op));
    const serverCursor = this.changeLog[this.changeLog.length - 1]?.serverVersion ?? 0;
    return { results, serverCursor };
  }

  async pull(request: PullArgs): Promise<SyncPullResponse> {
    const remaining = this.changeLog.filter((c) => c.serverVersion > request.cursor);
    const page = remaining.slice(0, request.limit);
    return {
      changes: page,
      nextCursor: page[page.length - 1]?.serverVersion ?? request.cursor,
      hasMore: remaining.length > page.length,
    };
  }

  snapshot(): Snapshot {
    return [...this.entities.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(
        ([k, v]) =>
          [
            k,
            { version: v.version, deleted: v.deleted, data: v.deleted ? {} : { ...v.data } },
          ] as const,
      );
  }

  private snapshotOf(entity: ServerEntity, entityId: string): Record<string, unknown> {
    if (entity.deleted) {
      return { id: entityId, version: entity.version, deleted: true };
    }
    return { id: entityId, version: entity.version, deleted: false, ...entity.data };
  }

  private appendChange(
    op: SyncOperation,
    version: number,
    tombstone: boolean,
    payload?: Record<string, unknown>,
  ): void {
    this.changeLog.push({
      serverVersion: this.changeLog.length + 1,
      entityType: op.entityType,
      entityId: op.entityId,
      op: op.op,
      version,
      tombstone,
      ...(payload !== undefined ? { payload } : {}),
    });
  }

  private conflict(op: SyncOperation, entity: ServerEntity): SyncOpResult {
    this.stats.conflicts += 1;
    return {
      opId: op.opId,
      status: 'conflict',
      errorCode: 'VERSION_MISMATCH',
      serverEntity: this.snapshotOf(entity, op.entityId),
    };
  }

  private applyOperation(op: SyncOperation): SyncOpResult {
    const alreadyProcessed = this.processed.get(op.opId);
    if (alreadyProcessed !== undefined) {
      return alreadyProcessed;
    }
    this.stats.processedOps += 1;

    const key = keyOf(op.entityType, op.entityId);
    const existing = this.entities.get(key);
    let result: SyncOpResult;

    switch (op.op) {
      case 'create': {
        if (existing !== undefined && !existing.deleted) {
          result = this.conflict(op, existing);
          break;
        }
        const entity: ServerEntity = {
          version: (existing?.version ?? 0) + 1,
          deleted: false,
          data: { ...op.payload },
        };
        this.entities.set(key, entity);
        this.appendChange(op, entity.version, false, { ...entity.data });
        this.stats.applied += 1;
        result = {
          opId: op.opId,
          status: 'applied',
          serverEntity: this.snapshotOf(entity, op.entityId),
        };
        break;
      }
      case 'update':
      case 'action': {
        if (existing === undefined) {
          this.stats.rejected += 1;
          result = { opId: op.opId, status: 'rejected', errorCode: 'NOT_FOUND' };
        } else if (existing.deleted) {
          result = this.conflict(op, existing);
        } else if (op.baseVersion !== existing.version) {
          result = this.conflict(op, existing);
        } else {
          existing.data = { ...existing.data, ...op.payload };
          existing.version += 1;
          this.appendChange(op, existing.version, false, { ...existing.data });
          this.stats.applied += 1;
          result = {
            opId: op.opId,
            status: 'applied',
            serverEntity: this.snapshotOf(existing, op.entityId),
          };
        }
        break;
      }
      case 'delete': {
        if (existing === undefined) {
          this.stats.rejected += 1;
          result = { opId: op.opId, status: 'rejected', errorCode: 'NOT_FOUND' };
        } else if (existing.deleted) {
          result = this.conflict(op, existing);
        } else if (op.baseVersion !== existing.version) {
          result = this.conflict(op, existing);
        } else {
          existing.deleted = true;
          existing.version += 1;
          this.appendChange(op, existing.version, true);
          this.stats.applied += 1;
          result = {
            opId: op.opId,
            status: 'applied',
            serverEntity: this.snapshotOf(existing, op.entityId),
          };
        }
        break;
      }
    }

    this.processed.set(op.opId, result);
    return result;
  }
}
