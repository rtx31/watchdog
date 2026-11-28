import { appendFileSync } from 'node:fs';
import type { TraceEvent } from '../types.js';

/** Appends one JSON line per event to a trace file. Synchronous by design:
 *  a run must never lose its audit trail to a pending async write. */
export class TraceWriter {
  private readonly tracePath: string;

  constructor(tracePath: string) {
    this.tracePath = tracePath;
  }

  append(event: Omit<TraceEvent, 'ts'>): void {
    const line = JSON.stringify({ ...event, ts: new Date().toISOString() });
    appendFileSync(this.tracePath, `${line}\n`, 'utf8');
  }

  close(): void {
    // No-op: writes are synchronous, nothing to flush.
  }
}
