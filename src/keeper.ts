// Permissionless TTL keeper planning, monitoring, and recovery.
//
// The vault exposes permissionless refresh functions; this module
// is the operational layer: it watches expiry ledgers for epoch,
// payout, and checkpoint entries, alerts before the deadline,
// plans bounded refresh batches (max 64 checkpoints per tx, the
// contract cap), and runs them with resumable state so an
// interrupted keeper restarts where it stopped instead of
// re-refreshing or skipping entries.

export interface ExpiringEntry {
  kind: "epoch" | "payout" | "checkpoint";
  customerId?: string;
  epoch?: number;
  checkpointIndex?: number;
  /** Ledger at which this entry expires if not refreshed. */
  liveUntilLedger: number;
}

export interface KeeperAlert {
  entry: ExpiringEntry;
  ledgersRemaining: number;
  severity: "warning" | "critical";
}

export interface RefreshBatch {
  customerId: string;
  start: number;
  count: number;
}

export const MAX_CHECKPOINTS_PER_TX = 64;

export function monitorExpiry(
  entries: ExpiringEntry[],
  currentLedger: number,
  warningWindow = 100_000,
  criticalWindow = 10_000,
): KeeperAlert[] {
  return entries
    .map((entry) => ({ entry, ledgersRemaining: entry.liveUntilLedger - currentLedger }))
    .filter((a) => a.ledgersRemaining <= warningWindow)
    .map((a) => ({ ...a, severity: a.ledgersRemaining <= criticalWindow ? "critical" as const : "warning" as const }))
    .sort((a, b) => a.ledgersRemaining - b.ledgersRemaining);
}

/** Plan bounded grouped refresh batches for one customer. */
export function planCheckpointRefresh(customerId: string, checkpointCount: number, alreadyDone = 0): RefreshBatch[] {
  const batches: RefreshBatch[] = [];
  for (let start = alreadyDone; start < checkpointCount; start += MAX_CHECKPOINTS_PER_TX) {
    batches.push({ customerId, start, count: Math.min(MAX_CHECKPOINTS_PER_TX, checkpointCount - start) });
  }
  return batches;
}

export interface KeeperState {
  /** customerId -> next checkpoint index to refresh. */
  nextIndex: Record<string, number>;
  completedBatches: number;
  lastRunLedger?: number;
  failures: Array<{ customerId: string; start: number; error: string; at: string }>;
}

export function emptyKeeperState(): KeeperState {
  return { nextIndex: {}, completedBatches: 0, failures: [] };
}

export type RefreshFn = (batch: RefreshBatch) => Promise<string>; // returns tx hash

/**
 * Run refresh batches for many customers. State is mutated after
 * every successful batch, so persisting it between batches makes
 * interruption safe: a restarted keeper resumes at nextIndex and
 * never skips a checkpoint. A failed batch is recorded and stops
 * that customer only; other customers continue.
 */
export async function runKeeper(
  customers: Array<{ customerId: string; checkpointCount: number }>,
  refresh: RefreshFn,
  state: KeeperState = emptyKeeperState(),
  currentLedger?: number,
): Promise<{ state: KeeperState; txHashes: string[] }> {
  const txHashes: string[] = [];
  for (const { customerId, checkpointCount } of customers) {
    const batches = planCheckpointRefresh(customerId, checkpointCount, state.nextIndex[customerId] ?? 0);
    for (const batch of batches) {
      try {
        const hash = await refresh(batch);
        txHashes.push(hash);
        state.nextIndex[customerId] = batch.start + batch.count;
        state.completedBatches += 1;
      } catch (error) {
        state.failures.push({
          customerId,
          start: batch.start,
          error: error instanceof Error ? error.message : String(error),
          at: new Date().toISOString(),
        });
        break; // resume this customer from nextIndex on restart
      }
    }
    if ((state.nextIndex[customerId] ?? 0) >= checkpointCount) {
      state.nextIndex[customerId] = 0; // cycle complete, next run starts fresh
    }
  }
  if (currentLedger !== undefined) state.lastRunLedger = currentLedger;
  return { state, txHashes };
}
