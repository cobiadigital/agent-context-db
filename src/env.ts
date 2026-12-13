import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';

export interface Env {
  DB: D1Database;
  OAUTH_KV: KVNamespace;
  CAPTURE_TOKEN: string;
  OWNER_PASSWORD: string;
  OAUTH_PROVIDER: OAuthHelpers;
}
