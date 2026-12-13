import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { handleApi } from './api';
import { handleAuthorize } from './authorize';
import type { Env } from './env';
import { mcpHandler } from './mcp';
import { handleReadLink } from './readlinks';
import { json } from './util';
import { VERSION } from './version';

const defaultHandler: ExportedHandler<Env> = {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/authorize') return handleAuthorize(request, env);
    if (pathname.startsWith('/api/')) return handleApi(request, env);
    if (pathname.startsWith('/t/')) return handleReadLink(request, env);
    if (pathname === '/health') return json({ ok: true, name: 'page-library', version: VERSION });
    if (pathname === '/') {
      return new Response(`Page Library ${VERSION}\nMCP endpoint: ${new URL('/mcp', request.url)}\n`, {
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
    return new Response('Not found', { status: 404 });
  },
};

/**
 * The provider needs absolute URLs for its resource metadata, so it is built per
 * origin on first use. That way the Worker works on workers.dev or a custom domain
 * with no extra configuration.
 */
const providers = new Map<string, OAuthProvider<Env>>();

function providerFor(origin: string): OAuthProvider<Env> {
  let provider = providers.get(origin);
  if (!provider) {
    provider = new OAuthProvider<Env>({
      apiRoute: '/mcp',
      apiHandler: mcpHandler as ExportedHandler<Env> & Required<Pick<ExportedHandler<Env>, 'fetch'>>,
      defaultHandler,
      authorizeEndpoint: '/authorize',
      tokenEndpoint: '/oauth/token',
      clientRegistrationEndpoint: '/oauth/register',
      scopesSupported: ['mcp:read', 'offline_access'],
      requiredScopes: ['mcp:read'],
      clientIdMetadataDocumentEnabled: true,
      accessTokenTTL: 60 * 60,
      refreshTokenTTL: 90 * 24 * 60 * 60,
      refreshTokenIdleTTL: 90 * 24 * 60 * 60,
      resourceMetadata: {
        resource: `${origin}/mcp`,
        authorization_servers: [origin],
        resource_name: 'Page Library',
      },
    });
    providers.set(origin, provider);
  }
  return provider;
}

export default {
  fetch(request, env, ctx) {
    const origin = new URL(request.url).origin.toLowerCase();
    return providerFor(origin).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
