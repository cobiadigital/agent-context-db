import { AuthorizationError, CimdFetchError, type ConsentDescription } from '@cloudflare/workers-oauth-provider';
import type { Env } from './env';
import { escapeHtml as e, safeEqual } from './util';

const MAX_FAILURES = 10;
const LOCK_WINDOW_SECONDS = 15 * 60;
const failKey = 'page-library:auth-failures';

function page(title: string, body: string, status = 200, headers?: Headers): Response {
  const h = headers ?? new Headers();
  h.set('Content-Type', 'text/html; charset=utf-8');
  h.set('X-Frame-Options', 'DENY');
  h.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'");
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(title)}</title>
<style>
body{font:17px/1.45 -apple-system,system-ui,sans-serif;max-width:28rem;margin:2rem auto;padding:0 1rem;color:#1d1d1f}
h1{font-size:1.4rem}input[type=password]{width:100%;font-size:17px;padding:.6rem;box-sizing:border-box;border:1px solid #bbb;border-radius:8px}
button{font-size:17px;padding:.6rem 1.2rem;border-radius:8px;border:0;margin:.8rem .5rem 0 0}
.allow{background:#0a66c2;color:#fff}.deny{background:#e5e5ea}.warn{color:#b00020}.muted{color:#666;font-size:.9rem}
</style></head><body>${body}</body></html>`,
    { status, headers: h },
  );
}

function consentHtml(d: ConsentDescription, handle: string, error?: string): string {
  const who = d.clientDomain
    ? `Published by <strong>${e(d.clientDomain)}</strong>.`
    : 'This app registered itself; its name is not verified.';
  return `<h1>Allow ${e(d.clientName)} to read your Page Library?</h1>
<p>${who} Access will be sent to <strong>${e(d.redirectHost)}</strong>.</p>
${d.redirectIsLoopback ? '<p class="warn"><strong>This sends access to an app on a computer.</strong> Continue only if you just started connecting from it.</p>' : ''}
<p class="muted">Access is read-only: list topics, list, search and read saved pages.</p>
${error ? `<p class="warn">${e(error)}</p>` : ''}
<form method="post">
<input type="hidden" name="handle" value="${e(handle)}">
<label for="pw">Owner password</label>
<input id="pw" type="password" name="password" autocomplete="current-password" autofocus>
<button class="allow" name="decision" value="approve">Allow</button>
<button class="deny" name="decision" value="deny">Deny</button>
</form>`;
}

async function failures(env: Env): Promise<number> {
  return Number((await env.OAUTH_KV.get(failKey)) ?? 0);
}

async function recordFailure(env: Env): Promise<void> {
  const n = (await failures(env)) + 1;
  await env.OAUTH_KV.put(failKey, String(n), { expirationTtl: LOCK_WINDOW_SECONDS });
}

/** GET/POST /authorize: single-user sign-in (OWNER_PASSWORD) plus consent. */
export async function handleAuthorize(request: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  try {
    if (!env.OWNER_PASSWORD) return page('Not set up', '<h1>Not set up</h1><p>The OWNER_PASSWORD secret is not set on the Worker.</p>', 500);

    if (request.method === 'GET') {
      const authRequest = await oauth.parseAuthRequest(request);
      const details = await oauth.describeConsent(authRequest);
      const consent = await oauth.beginConsent(authRequest);
      return page('Connect Page Library', consentHtml(details, consent.handle), 200, consent.headers);
    }

    if (request.method === 'POST') {
      const form = await request.formData();
      const handle = String(form.get('handle') ?? '');

      if (form.get('decision') !== 'approve') {
        const denied = await oauth.denyConsent(request, handle);
        return new Response(null, { status: 302, headers: denied.headers });
      }

      if ((await failures(env)) >= MAX_FAILURES) {
        return page('Locked', '<h1>Too many wrong passwords</h1><p>Wait 15 minutes, then start connecting again from the app.</p>', 429);
      }

      const password = String(form.get('password') ?? '');
      if (!(await safeEqual(password, env.OWNER_PASSWORD))) {
        await recordFailure(env);
        return page(
          'Wrong password',
          '<h1>Wrong password</h1><p>Go back to the app and start connecting again.</p>',
          403,
        );
      }

      const approved = await oauth.approveConsent(request, handle, { scope: approvedScopes(form) });
      const { redirectTo } = await oauth.completeAuthorization({
        request: approved.request,
        userId: 'owner',
        metadata: { label: 'Page Library owner' },
        scope: approved.request.scope,
        props: { userId: 'owner' },
      });
      approved.headers.set('Location', redirectTo);
      return new Response(null, { status: 302, headers: approved.headers });
    }

    return new Response('Method not allowed', { status: 405 });
  } catch (error) {
    if (error instanceof AuthorizationError && error.redirectTo) {
      return Response.redirect(error.redirectTo, 302);
    }
    if (error instanceof AuthorizationError || error instanceof CimdFetchError) {
      const message = error instanceof AuthorizationError ? error.description : 'This app could not be verified.';
      return page('Cannot connect', `<h1>Cannot connect</h1><p>${e(message ?? 'Invalid request.')}</p><p>Start connecting again from the app.</p>`, 400);
    }
    throw error;
  }
}

function approvedScopes(_form: FormData): string[] {
  return ['mcp:read'];
}
