import { MAX_MARKDOWN_BYTES, MAX_TOPIC_LENGTH, getTopic, listTopics, normalizeTopic, savePage } from './db';
import { readUrl } from './readlinks';
import type { Env } from './env';
import { CORS_HEADERS, json, safeEqual } from './util';

const MAX_BODY_BYTES = MAX_MARKDOWN_BYTES + 64_000;

function err(status: number, error: string): Response {
  return json({ ok: false, error }, status, CORS_HEADERS);
}

async function authorized(request: Request, env: Env): Promise<boolean> {
  const header = request.headers.get('Authorization') ?? '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match || !env.CAPTURE_TOKEN) return false;
  return safeEqual(match[1].trim(), env.CAPTURE_TOKEN);
}

/** Handles /api/* for the Safari userscript. */
export async function handleApi(request: Request, env: Env): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
  const { pathname, origin } = new URL(request.url);

  if (!env.CAPTURE_TOKEN) return err(500, 'CAPTURE_TOKEN secret is not set on the Worker.');
  if (!(await authorized(request, env))) return err(401, 'Missing or wrong capture token.');

  if (pathname === '/api/topics' && request.method === 'GET') {
    const topics = await listTopics(env.DB, 200);
    const withLinks = await Promise.all(topics.map(async (t) => ({ ...t, read_url: await readUrl(env, origin, t) })));
    return json({ ok: true, topics: withLinks }, 200, CORS_HEADERS);
  }

  if (pathname === '/api/pages' && request.method === 'POST') {
    const declared = Number(request.headers.get('Content-Length') ?? 0);
    if (declared > MAX_BODY_BYTES) return err(413, 'Page is too large: markdown must be under 1 MB.');

    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES * 2) return err(413, 'Page is too large: markdown must be under 1 MB.');

    let body: Record<string, unknown>;
    try {
      body = JSON.parse(raw);
    } catch {
      return err(400, 'Request body must be JSON.');
    }

    const topic = normalizeTopic(body.topic);
    const url = typeof body.url === 'string' ? body.url.trim() : '';
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 500) : '';
    const markdown = typeof body.markdown === 'string' ? body.markdown : '';
    const capturedRaw = typeof body.captured_at === 'string' ? body.captured_at : '';

    if (!topic) return err(400, 'Topic is required.');
    if (topic.length > MAX_TOPIC_LENGTH) return err(400, `Topic must be ${MAX_TOPIC_LENGTH} characters or fewer.`);
    if (!/^https?:\/\//i.test(url) || url.length > 4000) return err(400, 'A valid http(s) URL is required.');
    if (!markdown.trim()) return err(400, 'Markdown is empty: nothing was captured.');

    const bytes = new TextEncoder().encode(markdown).length;
    if (bytes > MAX_MARKDOWN_BYTES) {
      return err(413, `Page is too large: ${(bytes / 1_000_000).toFixed(2)} MB of markdown, limit is 1 MB. Try selecting part of the page.`);
    }

    const parsed = capturedRaw ? new Date(capturedRaw) : new Date();
    const captured_at = Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();

    const saved = await savePage(env.DB, { topic, url, title, markdown, captured_at });
    const topicRow = await getTopic(env.DB, saved.topic);
    const read_url = topicRow ? await readUrl(env, origin, topicRow) : undefined;
    return json({ ok: true, ...saved, bytes, read_url }, saved.created ? 201 : 200, CORS_HEADERS);
  }

  return err(404, 'Not found.');
}
