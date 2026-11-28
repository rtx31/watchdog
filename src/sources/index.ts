import type { RawItem, WatchdogConfig } from '../types.js';
import { fetchRss } from './rss.js';
import { fetchGithub } from './github.js';
import { loadFixtures } from './fixtures.js';

export interface PollResult {
  items: RawItem[];
  errors: { sourceId: string; error: string }[];
}

/**
 * Poll every configured source (or only `onlyIds`, when given). Never throws
 * overall: a failing source is recorded in `errors` and polling continues.
 */
export async function pollSources(
  config: WatchdogConfig,
  onlyIds?: string[],
): Promise<PollResult> {
  const items: RawItem[] = [];
  const errors: PollResult['errors'] = [];
  const sources =
    onlyIds && onlyIds.length > 0
      ? config.sources.filter((s) => onlyIds.includes(s.id))
      : config.sources;

  for (const source of sources) {
    try {
      let fetched: RawItem[];
      switch (source.kind) {
        case 'rss':
          fetched = await fetchRss(source);
          break;
        case 'github':
          fetched = await fetchGithub(source);
          break;
        case 'fixture':
          fetched = await loadFixtures(source);
          break;
        default:
          throw new Error(`unknown source kind for ${source.id}`);
      }
      items.push(...fetched);
    } catch (err) {
      errors.push({
        sourceId: source.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return { items, errors };
}
