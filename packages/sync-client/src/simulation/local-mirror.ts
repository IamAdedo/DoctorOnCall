import type { SyncChange, SyncEntityType, SyncOperation } from '@doctoroncall/contracts';
import type { LocalEntityApplier } from '../client.js';

/**
 * In-memory local entity store used by the simulation harness. It mirrors what a
 * React Native SQLite applier does: server changes and server entities overwrite
 * local state, tombstones mark deletion, and local operations apply optimistically
 * until the server confirms (or conflicts and overwrites them).
 */

export interface MirrorEntry {
  readonly version: number;
  readonly deleted: boolean;
  readonly data: Record<string, unknown>;
}

export type Snapshot = ReadonlyArray<readonly [string, MirrorEntry]>;

function keyOf(entityType: string, entityId: string): string {
  return `${entityType}:${entityId}`;
}

function entityDataOf(entity: Record<string, unknown>): Record<string, unknown> {
  const { id: _id, version: _version, deleted: _deleted, ...data } = entity;
  return data;
}

export class LocalMirror implements LocalEntityApplier {
  private readonly store = new Map<string, MirrorEntry>();

  get(entityType: string, entityId: string): MirrorEntry | undefined {
    return this.store.get(keyOf(entityType, entityId));
  }

  applyChange(change: SyncChange): void {
    const key = keyOf(change.entityType, change.entityId);
    if (change.tombstone) {
      this.store.set(key, { version: change.version, deleted: true, data: {} });
    } else {
      this.store.set(key, {
        version: change.version,
        deleted: false,
        data: { ...(change.payload ?? {}) },
      });
    }
  }

  applyServerEntity(
    entityType: SyncEntityType,
    entityId: string,
    entity: Record<string, unknown>,
  ): void {
    const deleted = entity['deleted'] === true;
    const version = typeof entity['version'] === 'number' ? entity['version'] : 0;
    this.store.set(keyOf(entityType, entityId), {
      version,
      deleted,
      data: deleted ? {} : entityDataOf(entity),
    });
  }

  /** Optimistic local apply of a queued operation (offline write path). */
  applyLocalOperation(operation: SyncOperation): void {
    const key = keyOf(operation.entityType, operation.entityId);
    if (operation.op === 'delete') {
      this.store.set(key, { version: operation.baseVersion + 1, deleted: true, data: {} });
      return;
    }
    const existing = this.store.get(key);
    const data =
      operation.op === 'create'
        ? { ...operation.payload }
        : { ...(existing?.data ?? {}), ...operation.payload };
    this.store.set(key, { version: operation.baseVersion + 1, deleted: false, data });
  }

  snapshot(): Snapshot {
    return [...this.store.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(
        ([k, v]) => [k, { version: v.version, deleted: v.deleted, data: { ...v.data } }] as const,
      );
  }
}
