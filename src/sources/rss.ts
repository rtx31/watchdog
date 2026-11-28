import { XMLParser } from 'fast-xml-parser';
import type { RawItem, SourceDef } from '../types.js';
import { fetchWithRetry } from '../lib/retry.js';

function asArray<T>(v: T | T[] | undefined): T[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function textOf(v: unknown): string {
  if (typeof v === 'string') return v;
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o['#text'] === 'string') return o['#text'];
  }
  return '';
}

function extractUrls(text: string): string[] {
  const found = text.match(/https?:\/\/[^\s"'<>]+/g) ?? [];
  return [...new Set(found)];
}

function linkHref(link: unknown): string {
  if (typeof link === 'string') return link;
  if (link !== null && typeof link === 'object') {
    const o = link as Record<string, unknown>;
    if (typeof o['@_href'] === 'string') return o['@_href'];
    if (typeof o['href'] === 'string') return o['href'];
  }
  return '';
}

/** Prefer the rel="alternate" link (Atom), else the first link with an href. */
function pickLink(link: unknown): string {
  const links = asArray(link);
  for (const l of links) {
    if (l !== null && typeof l === 'object') {
      const o = l as Record<string, unknown>;
      if (o['@_rel'] === 'alternate' && typeof o['@_href'] === 'string') return o['@_href'];
    }
  }
  for (const l of links) {
    const href = linkHref(l);
    if (href) return href;
  }
  return '';
}

function authorOf(entry: Record<string, unknown>): string | undefined {
  const author = entry['author'];
  if (typeof author === 'string') return author || undefined;
  if (author !== null && typeof author === 'object') {
    const name = (author as Record<string, unknown>)['name'];
    if (typeof name === 'string') return name || undefined;
  }
  const dcCreator = entry['dc:creator'];
  if (typeof dcCreator === 'string') return dcCreator || undefined;
  return undefined;
}

function toRawItem(
  entry: Record<string, unknown>,
  source: SourceDef,
): RawItem {
  const title = textOf(entry['title']).trim();
  const body = (
    textOf(entry['description']) ||
    textOf(entry['content:encoded']) ||
    textOf(entry['content']) ||
    textOf(entry['summary'])
  ).trim();
  const url = pickLink(entry['link']) || undefined;
  const publishedAt =
    textOf(entry['pubDate']) ||
    textOf(entry['published']) ||
    textOf(entry['updated']) ||
    undefined;
  const links = [...new Set([...(url ? [url] : []), ...extractUrls(body)])];
  return {
    sourceId: source.id,
    sourceLabel: source.label,
    title,
    body,
    author: authorOf(entry),
    url,
    publishedAt: publishedAt || undefined,
    links,
  };
}

/** Fetch an RSS 2.0 or Atom feed, returning at most 10 items. */
export async function fetchRss(source: SourceDef): Promise<RawItem[]> {
  const feedUrl = (source.url ?? '').trim();
  if (!feedUrl) throw new Error(`rss source ${source.id} has no url`);
  const res = await fetchWithRetry(feedUrl, {
    headers: { 'User-Agent': 'watchdog-agentware', Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' },
  });
  const xml = await res.text();
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    trimValues: true,
  });
  const parsed = parser.parse(xml) as Record<string, unknown>;

  let entries: Record<string, unknown>[] = [];
  const rss = parsed['rss'] as Record<string, unknown> | undefined;
  if (rss && typeof rss === 'object') {
    const channel = rss['channel'] as Record<string, unknown> | undefined;
    if (channel && typeof channel === 'object') {
      entries = asArray(channel['item']).filter(
        (e): e is Record<string, unknown> => e !== null && typeof e === 'object',
      );
    }
  }
  if (entries.length === 0) {
    const feed = parsed['feed'] as Record<string, unknown> | undefined;
    if (feed && typeof feed === 'object') {
      entries = asArray(feed['entry']).filter(
        (e): e is Record<string, unknown> => e !== null && typeof e === 'object',
      );
    }
  }

  return entries.slice(0, 10).map((entry) => toRawItem(entry, source));
}
