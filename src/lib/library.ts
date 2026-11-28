import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import initSqlJs from 'sql.js';
import type { NormalizedItem, ScoredItem } from '../types.js';

type SqlJsStatic = Awaited<ReturnType<typeof initSqlJs>>;
type Db = InstanceType<SqlJsStatic['Database']>;

export interface Library {
  hasHash(hash: string): boolean;
  upsert(scored: ScoredItem): void;
  listRecent(limit: number): ScoredItem[];
  allHashes(): Set<string>;
  close(): void;
}

const CREATE_TABLE = `
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  content_hash TEXT UNIQUE,
  source_id TEXT,
  title TEXT,
  body TEXT,
  author TEXT,
  url TEXT,
  published_at TEXT,
  score_total INTEGER,
  score_json TEXT,
  gate_json TEXT,
  decision TEXT,
  created_at TEXT
)`;

const COLUMNS =
  'id, content_hash, source_id, title, body, author, url, published_at, score_total, score_json, gate_json, decision, created_at';

function rowToScored(row: Record<string, unknown>): ScoredItem {
  const url = typeof row['url'] === 'string' ? row['url'] : undefined;
  const item: NormalizedItem = {
    sourceId: typeof row['source_id'] === 'string' ? row['source_id'] : '',
    // source_label is not a stored column; fall back to the source id.
    sourceLabel: typeof row['source_id'] === 'string' ? row['source_id'] : '',
    title: typeof row['title'] === 'string' ? row['title'] : '',
    body: typeof row['body'] === 'string' ? row['body'] : '',
    author: typeof row['author'] === 'string' ? row['author'] : undefined,
    url,
    publishedAt: typeof row['published_at'] === 'string' ? row['published_at'] : undefined,
    links: url ? [url] : [],
    id: typeof row['id'] === 'string' ? row['id'] : '',
    contentHash: typeof row['content_hash'] === 'string' ? row['content_hash'] : '',
    fetchedAt: typeof row['created_at'] === 'string' ? row['created_at'] : '',
  };
  let gate: ScoredItem['gate'] = { verdict: 'pass' };
  if (typeof row['gate_json'] === 'string') {
    try {
      gate = JSON.parse(row['gate_json']) as ScoredItem['gate'];
    } catch {
      gate = { verdict: 'pass' };
    }
  }
  let score: ScoredItem['score'];
  if (typeof row['score_json'] === 'string' && row['score_json']) {
    try {
      score = JSON.parse(row['score_json']) as NonNullable<ScoredItem['score']>;
    } catch {
      score = undefined;
    }
  }
  const decision = row['decision'];
  return {
    item,
    gate,
    ...(score ? { score } : {}),
    decision:
      decision === 'recommended' || decision === 'watched' || decision === 'rejected'
        ? decision
        : 'watched',
  };
}

/** Open (or create) the sql.js SQLite reference library at dbPath. */
export async function openLibrary(dbPath: string): Promise<Library> {
  mkdirSync(dirname(dbPath), { recursive: true });
  const SQL = await initSqlJs();
  let db: Db;
  if (existsSync(dbPath)) {
    db = new SQL.Database(new Uint8Array(readFileSync(dbPath)));
  } else {
    db = new SQL.Database();
  }
  db.run(CREATE_TABLE);

  return {
    hasHash(hash: string): boolean {
      const stmt = db.prepare('SELECT 1 FROM items WHERE content_hash = ? LIMIT 1');
      try {
        stmt.bind([hash]);
        return stmt.step();
      } finally {
        stmt.free();
      }
    },

    upsert(scored: ScoredItem): void {
      const { item, gate, score, decision } = scored;
      db.run(
        `INSERT OR REPLACE INTO items (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          item.id,
          item.contentHash,
          item.sourceId,
          item.title,
          item.body,
          item.author ?? null,
          item.url ?? null,
          item.publishedAt ?? null,
          score ? score.total : null,
          score ? JSON.stringify(score) : null,
          JSON.stringify(gate),
          decision,
          item.fetchedAt,
        ],
      );
    },

    listRecent(limit: number): ScoredItem[] {
      const n = Math.max(0, Math.floor(limit));
      const stmt = db.prepare(
        `SELECT ${COLUMNS} FROM items ORDER BY created_at DESC LIMIT ?`,
      );
      try {
        stmt.bind([n]);
        const out: ScoredItem[] = [];
        while (stmt.step()) {
          const row = stmt.getAsObject() as Record<string, unknown>;
          out.push(rowToScored(row));
        }
        return out;
      } finally {
        stmt.free();
      }
    },

    allHashes(): Set<string> {
      const results = db.exec('SELECT content_hash FROM items');
      const hashes = new Set<string>();
      for (const result of results) {
        for (const row of result.values) {
          if (typeof row[0] === 'string') hashes.add(row[0]);
        }
      }
      return hashes;
    },

    close(): void {
      const data = db.export();
      writeFileSync(dbPath, data);
      db.close();
    },
  };
}
