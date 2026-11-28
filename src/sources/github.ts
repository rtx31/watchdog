import type { RawItem, SourceDef } from '../types.js';
import { fetchWithRetry } from '../lib/retry.js';

interface GithubCommit {
  sha: string;
  html_url: string;
  commit: {
    message: string;
    author?: { name?: string; date?: string };
    committer?: { name?: string; date?: string };
  };
}

/** Fetch the latest 5 commits of a GitHub repo (`owner/repo`). */
export async function fetchGithub(source: SourceDef): Promise<RawItem[]> {
  const repo = (source.url ?? '').trim();
  if (!repo || !repo.includes('/')) {
    throw new Error(`github source ${source.id} has no owner/repo url`);
  }
  const apiUrl = `https://api.github.com/repos/${repo}/commits?per_page=5`;
  let res: Response;
  try {
    res = await fetchWithRetry(apiUrl, {
      headers: {
        'User-Agent': 'watchdog-agentware',
        Accept: 'application/vnd.github+json',
      },
    });
  } catch (err) {
    if (err instanceof Error && /HTTP 403/.test(err.message)) {
      throw new Error('github-rate-limited');
    }
    throw err;
  }
  const data = (await res.json()) as GithubCommit[];
  if (!Array.isArray(data)) return [];
  return data.map((c) => {
    const message = c.commit.message ?? '';
    const title = message.split('\n')[0]?.trim() ?? '';
    const author =
      c.commit.committer?.name ?? c.commit.author?.name ?? undefined;
    const publishedAt =
      c.commit.committer?.date ?? c.commit.author?.date ?? undefined;
    return {
      sourceId: source.id,
      sourceLabel: source.label,
      title,
      body: message.trim(),
      author,
      url: c.html_url,
      publishedAt,
      links: c.html_url ? [c.html_url] : [],
    };
  });
}
