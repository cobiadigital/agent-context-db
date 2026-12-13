export const MAX_MARKDOWN_BYTES = 1_000_000;
export const MAX_TOPIC_LENGTH = 100;

export interface TopicRow {
  id: number;
  name: string;
  page_count: number;
  updated_at: string;
}

export interface PageSummary {
  id: number;
  title: string;
  url: string;
  captured_at: string;
}

export interface PageRow extends PageSummary {
  topic: string;
  markdown: string;
}

export interface SearchHit extends PageSummary {
  topic: string;
  snippet: string;
}

export function normalizeTopic(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
}

const now = () => new Date().toISOString();

/** Insert or update a page. The same URL in the same topic updates the existing row. */
export async function savePage(
  db: D1Database,
  input: { topic: string; url: string; title: string; markdown: string; captured_at: string },
): Promise<{ id: number; topic: string; created: boolean }> {
  const ts = now();
  const topic = await db
    .prepare(
      `INSERT INTO topics (name, created_at, updated_at) VALUES (?1, ?2, ?2)
       ON CONFLICT (name) DO UPDATE SET updated_at = excluded.updated_at
       RETURNING id, name`,
    )
    .bind(input.topic, ts)
    .first<{ id: number; name: string }>();
  if (!topic) throw new Error('Could not save topic');

  const page = await db
    .prepare(
      `INSERT INTO pages (topic_id, url, title, markdown, captured_at, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
       ON CONFLICT (topic_id, url) DO UPDATE SET
         title = excluded.title,
         markdown = excluded.markdown,
         captured_at = excluded.captured_at,
         updated_at = excluded.updated_at
       RETURNING id, created_at = updated_at AS created`,
    )
    .bind(topic.id, input.url, input.title, input.markdown, input.captured_at, ts)
    .first<{ id: number; created: number }>();
  if (!page) throw new Error('Could not save page');

  return { id: page.id, topic: topic.name, created: page.created === 1 };
}

/** Topics with page counts, most recently saved to first. */
export async function listTopics(db: D1Database, limit = 500): Promise<TopicRow[]> {
  const { results } = await db
    .prepare(
      `SELECT t.id, t.name, t.updated_at, COUNT(p.id) AS page_count
       FROM topics t LEFT JOIN pages p ON p.topic_id = t.id
       GROUP BY t.id
       ORDER BY t.updated_at DESC
       LIMIT ?1`,
    )
    .bind(limit)
    .all<TopicRow>();
  return results;
}

export async function listPages(db: D1Database, topic: string): Promise<PageSummary[] | null> {
  const t = await db.prepare('SELECT id FROM topics WHERE name = ?1').bind(topic).first<{ id: number }>();
  if (!t) return null;
  const { results } = await db
    .prepare(
      `SELECT id, title, url, captured_at FROM pages
       WHERE topic_id = ?1 ORDER BY captured_at DESC`,
    )
    .bind(t.id)
    .all<PageSummary>();
  return results;
}

/**
 * Turn free text into a safe FTS5 query: every word is quoted, so operators and
 * punctuation in the user's text can't cause a syntax error. Words are ANDed.
 */
export function toFtsQuery(query: string, mode: 'all' | 'any' = 'all'): string {
  const terms = query.match(/[\p{L}\p{N}_]+/gu) ?? [];
  return terms
    .slice(0, 20)
    .map((t) => `"${t}"`)
    .join(mode === 'all' ? ' ' : ' OR ');
}

export async function searchPages(
  db: D1Database,
  query: string,
  topic?: string,
  limit = 20,
): Promise<SearchHit[]> {
  const all = await runSearch(db, toFtsQuery(query, 'all'), topic, limit);
  if (all.length) return all;
  // Nothing has every word: fall back to pages with any of them, best first.
  return runSearch(db, toFtsQuery(query, 'any'), topic, limit);
}

async function runSearch(db: D1Database, fts: string, topic: string | undefined, limit: number): Promise<SearchHit[]> {
  if (!fts) return [];
  const topicClause = topic ? 'AND t.name = ?3' : '';
  const stmt = db.prepare(
    `SELECT p.id, p.title, p.url, p.captured_at, t.name AS topic,
            snippet(pages_fts, 1, '**', '**', '…', 24) AS snippet
     FROM pages_fts
     JOIN pages p ON p.id = pages_fts.rowid
     JOIN topics t ON t.id = p.topic_id
     WHERE pages_fts MATCH ?1 ${topicClause}
     ORDER BY bm25(pages_fts, 5.0, 1.0)
     LIMIT ?2`,
  );
  const bound = topic ? stmt.bind(fts, limit, topic) : stmt.bind(fts, limit);
  const { results } = await bound.all<SearchHit>();
  return results;
}

export async function getPage(db: D1Database, id: number): Promise<PageRow | null> {
  return db
    .prepare(
      `SELECT p.id, p.title, p.url, p.captured_at, p.markdown, t.name AS topic
       FROM pages p JOIN topics t ON t.id = p.topic_id
       WHERE p.id = ?1`,
    )
    .bind(id)
    .first<PageRow>();
}

export async function getTopic(db: D1Database, name: string): Promise<{ id: number; name: string } | null> {
  return db.prepare('SELECT id, name FROM topics WHERE name = ?1').bind(name).first<{ id: number; name: string }>();
}

export async function getTopicById(db: D1Database, id: number): Promise<{ id: number; name: string } | null> {
  return db.prepare('SELECT id, name FROM topics WHERE id = ?1').bind(id).first<{ id: number; name: string }>();
}

/** Every page in a topic with its markdown, newest first. */
export async function listPagesWithMarkdown(db: D1Database, topicId: number): Promise<PageRow[]> {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.title, p.url, p.captured_at, p.markdown, t.name AS topic
       FROM pages p JOIN topics t ON t.id = p.topic_id
       WHERE p.topic_id = ?1 ORDER BY p.captured_at DESC`,
    )
    .bind(topicId)
    .all<PageRow>();
  return results;
}
