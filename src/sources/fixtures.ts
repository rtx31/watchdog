import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { RawItem, SourceDef } from '../types.js';

/** Load a fixture JSON file `{ items: RawItem[] }`, resolved relative to the
 *  repo root (process.cwd()). */
export async function loadFixtures(source: SourceDef): Promise<RawItem[]> {
  const rel = (source.url ?? '').trim();
  if (!rel) throw new Error(`fixture source ${source.id} has no url`);
  const path = resolve(process.cwd(), rel);
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as { items?: RawItem[] };
  const items = parsed.items ?? [];
  return items.map((it) => ({
    ...it,
    sourceId: it.sourceId || source.id,
    sourceLabel: it.sourceLabel || source.label,
    links: it.links ?? [],
  }));
}
