import {
  syncPullResponseSchema,
  syncPushResponseSchema,
  type SyncChange,
  type SyncEntityType,
  type SyncOperation,
  type SyncPullResponse,
  type SyncPushRequest,
  type SyncPushResponse,
} from '@doctoroncall/contracts';
import { conflictPolicyFor, type ConflictPolicy } from './conflict.js';
import { Outbox } from './outbox.js';

/**
 * Offline sync client (FR-SYNC-02..08).
 *
 * Push removes operations from the outbox only for ops the server explicitly
 * acknowledged (`applied`, `conflict`, `rejected`); unacknowledged ops stay queued.
 * Pull advances the cursor only after a whole batch has been applied locally, so a
 * failed batch is safely reapplied (appliers must be idempotent per serverVersion).
 * Conflicts and dead letters are preserved for human review - never silently dropped.
 */

export interface SyncTransport {
  push(request: SyncPushRequest): Promise<SyncPushResponse>;
  pull(request: { deviceId: string; cursor: number; limit: number }): Promise<SyncPullResponse>;
}

export interface LocalEntityApplier {
  applyChange(change: SyncChange): Promise<void> | void;
  applyServerEntity(
    entityType: SyncEntityType,
    entityId: string,
    entity: Record<string, unknown>,
  ): Promise<void> | void;
}

export interface CursorStore {
  get(): number;
  set(cursor: number): void;
}

export class InMemoryCursorStore implements CursorStore {
  private cursor: number;

  constructor(initial = 0) {
    this.cursor = initial;
  }

  get(): number {
    return this.cursor;
  }

  set(cursor: number): void {
    this.cursor = cursor;
  }
}

export class SyncProtocolError extends Error {
  readonly code: 'out_of_order' | 'cursor_regressed' | 'too_many_batches';

  constructor(code: SyncProtocolError['code'], message: string) {
    super(message);
    this.name = 'SyncProtocolError';
    this.code = code;
  }
}

/** Batch sizes per bandwidth profile (FR-SYNC-08): metered links move less, less often. */
export const BANDWIDTH_PROFILES = {
  low: { pushBatchSize: 10, pullBatchSize: 25 },
  medium: { pushBatchSize: 50, pullBatchSize: 100 },
  high: { pushBatchSize: 200, pullBatchSize: 500 },
} as const;
export type BandwidthProfile = keyof typeof BANDWIDTH_PROFILES;

export interface SyncConflictRecord {
  readonly operation: SyncOperation;
  readonly policy: ConflictPolicy;
  readonly serverEntity?: Record<string, unknown>;
  readonly errorCode?: string;
}

export interface SyncDeadLetter {
  readonly operation: SyncOperation;
  readonly errorCode?: string;
  readonly message?: string;
}

export interface PushSummary {
  readonly sent: number;
  readonly applied: number;
  readonly conflicts: number;
  readonly rejected: number;
  readonly remaining: number;
}

export interface PullSummary {
  readonly applied: number;
  readonly cursor: number;
  readonly batches: number;
}

export interface SyncNowSummary {
  readonly push: PushSummary;
  readonly pull: PullSummary;
}

export interface SyncClientOptions {
  readonly deviceId: string;
  readonly transport: SyncTransport;
  readonly applier: LocalEntityApplier;
  readonly outbox?: Outbox;
  readonly cursorStore?: CursorStore;
  readonly profile?: BandwidthProfile;
  readonly pushBatchSize?: number;
  readonly pullBatchSize?: number;
}

const MAX_PULL_BATCHES = 10_000;

export class SyncClient {
  private readonly deviceId: string;
  private readonly transport: SyncTransport;
  private readonly applier: LocalEntityApplier;
  private readonly outbox: Outbox;
  private readonly cursorStore: CursorStore;
  private readonly pushBatchSize: number;
  private readonly pullBatchSize: number;
  private readonly conflicts: SyncConflictRecord[] = [];
  private readonly deadLetters: SyncDeadLetter[] = [];

  constructor(options: SyncClientOptions) {
    const profile = options.profile !== undefined ? BANDWIDTH_PROFILES[options.profile] : undefined;
    this.deviceId = options.deviceId;
    this.transport = options.transport;
    this.applier = options.applier;
    this.outbox = options.outbox ?? new Outbox();
    this.cursorStore = options.cursorStore ?? new InMemoryCursorStore();
    this.pushBatchSize = options.pushBatchSize ?? profile?.pushBatchSize ?? 50;
    this.pullBatchSize = options.pullBatchSize ?? profile?.pullBatchSize ?? 100;
  }

  queueOperation(operation: SyncOperation): boolean {
    return this.outbox.enqueue(operation);
  }

  pendingCount(): number {
    return this.outbox.size;
  }

  listConflicts(): readonly SyncConflictRecord[] {
    return [...this.conflicts];
  }

  listDeadLetters(): readonly SyncDeadLetter[] {
    return [...this.deadLetters];
  }

  getCursor(): number {
    return this.cursorStore.get();
  }

  async syncPush(): Promise<PushSummary> {
    const batch = this.outbox.peekBatch(this.pushBatchSize);
    if (batch.length === 0) {
      return { sent: 0, applied: 0, conflicts: 0, rejected: 0, remaining: 0 };
    }

    const response = syncPushResponseSchema.parse(
      await this.transport.push({ deviceId: this.deviceId, operations: batch }),
    );
    const resultsByOpId = new Map(response.results.map((r) => [r.opId, r]));

    const acknowledged: string[] = [];
    const newConflicts: SyncConflictRecord[] = [];
    const newDeadLetters: SyncDeadLetter[] = [];
    let applied = 0;

    for (const operation of batch) {
      const result = resultsByOpId.get(operation.opId);
      if (result === undefined) continue; // unacknowledged: stays in the outbox

      if (result.status === 'applied') {
        applied += 1;
        acknowledged.push(operation.opId);
        if (result.serverEntity !== undefined) {
          await this.applier.applyServerEntity(
            operation.entityType,
            operation.entityId,
            result.serverEntity,
          );
        }
      } else if (result.status === 'conflict') {
        acknowledged.push(operation.opId);
        newConflicts.push({
          operation,
          policy: conflictPolicyFor(operation.entityType),
          ...(result.serverEntity !== undefined ? { serverEntity: result.serverEntity } : {}),
          ...(result.errorCode !== undefined ? { errorCode: result.errorCode } : {}),
        });
        if (result.serverEntity !== undefined) {
          await this.applier.applyServerEntity(
            operation.entityType,
            operation.entityId,
            result.serverEntity,
          );
        }
      } else {
        acknowledged.push(operation.opId);
        newDeadLetters.push({
          operation,
          ...(result.errorCode !== undefined ? { errorCode: result.errorCode } : {}),
          ...(result.message !== undefined ? { message: result.message } : {}),
        });
      }
    }

    this.outbox.remove(acknowledged);
    this.conflicts.push(...newConflicts);
    this.deadLetters.push(...newDeadLetters);

    return {
      sent: batch.length,
      applied,
      conflicts: newConflicts.length,
      rejected: newDeadLetters.length,
      remaining: this.outbox.size,
    };
  }

  async syncPull(): Promise<PullSummary> {
    let applied = 0;
    let batches = 0;

    for (;;) {
      if (batches >= MAX_PULL_BATCHES) {
        throw new SyncProtocolError(
          'too_many_batches',
          `Pull exceeded ${MAX_PULL_BATCHES} batches without completing`,
        );
      }
      const cursor = this.cursorStore.get();
      const response = syncPullResponseSchema.parse(
        await this.transport.pull({
          deviceId: this.deviceId,
          cursor,
          limit: this.pullBatchSize,
        }),
      );

      let previous = cursor;
      for (const change of response.changes) {
        if (change.serverVersion <= previous) {
          throw new SyncProtocolError(
            'out_of_order',
            `Change serverVersion ${change.serverVersion} is not after cursor ${previous}`,
          );
        }
        previous = change.serverVersion;
      }
      if (response.nextCursor < previous) {
        throw new SyncProtocolError(
          'cursor_regressed',
          `nextCursor ${response.nextCursor} is behind last change ${previous}`,
        );
      }

      for (const change of response.changes) {
        await this.applier.applyChange(change);
        applied += 1;
      }
      this.cursorStore.set(response.nextCursor);
      batches += 1;

      if (!response.hasMore) break;
    }

    return { applied, cursor: this.cursorStore.get(), batches };
  }

  async syncNow(): Promise<SyncNowSummary> {
    const push = await this.syncPush();
    const pull = await this.syncPull();
    return { push, pull };
  }
}
