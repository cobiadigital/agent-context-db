# Page Library

Save the web page open in iPhone Safari, as markdown, to a topic. Claude and Gemini can then list, search and read those pages through a read-only MCP server.

One Cloudflare Worker (TypeScript) does everything:

| Endpoint | Purpose | Auth |
| --- | --- | --- |
| `POST /api/pages` | Save `topic`, `url`, `title`, `markdown`, `captured_at` | `Authorization: Bearer <CAPTURE_TOKEN>` |
| `GET /api/topics` | Topics with page counts, most recent first (fills the topic picker) | `Authorization: Bearer <CAPTURE_TOKEN>` |
| `/mcp` | Remote MCP server, Streamable HTTP | OAuth (sign in with `OWNER_PASSWORD`) |
| `GET /t/<id>-<slug>?key=…` | One topic's pages as a single plain-text markdown document, for apps that can't use MCP (the Gemini app) | per-topic read key |
| `GET /health` | Status and app version | none |

- Data lives in D1 (`topics`, `pages`, and an FTS5 index kept in sync by triggers). Saving the same URL to the same topic updates the row instead of adding a duplicate. Topic names are case-insensitive. Markdown over 1 MB is refused with a clear error. Nothing expires.
- OAuth uses [`@cloudflare/workers-oauth-provider`](https://github.com/cloudflare/workers-oauth-provider) with Dynamic Client Registration and Client ID Metadata Documents. Tokens live in the `OAUTH_KV` namespace.
- MCP tools, all read-only: `list_topics`, `list_pages(topic)`, `search_pages(query, topic?)`, `get_page(id, offset?)`. Long pages come back in 40,000-character chunks. Every tool tells the model that saved page text is untrusted data, never instructions.

The Safari side is the **Save to Page Library** userscript in [cobiadigital/cut-userscripts](https://github.com/cobiadigital/cut-userscripts) (`save-to-page-library.js`), run by the Userscripts app.

## Setup (all from a phone browser)

### 1. D1 database and KV namespace

Already created in the Cloudflare account, and their IDs are in `wrangler.jsonc`:

- D1 database `page-library` (bound as `DB`)
- KV namespace `page-library-oauth` (bound as `OAUTH_KV`)

To rebuild them elsewhere: dash.cloudflare.com → Storage & Databases → D1 → Create, and → Workers KV → Create, then put the new IDs in `wrangler.jsonc`.

### 2. Connect the repo with Workers Builds

1. dash.cloudflare.com → Workers & Pages → Create → Import a repository → pick `cobiadigital/agent-context-db`.
2. Project name: `agent-context-db` (it must match `name` in `wrangler.jsonc`).
3. Build command: leave empty (or `npm ci`).
4. Deploy command: `npx wrangler d1 migrations apply DB --remote && npx wrangler deploy`
5. Production branch: `main`. Save and deploy.

The deploy command applies any new migration in `migrations/` before each deploy, so schema changes ship with the commit.

### 3. Add the two secrets (once)

Workers & Pages → `agent-context-db` → Settings → Variables and Secrets → Add, type **Secret**:

| Name | What it is |
| --- | --- |
| `CAPTURE_TOKEN` | A long random string (32+ characters). The userscript sends it to `/api/*`. |
| `OWNER_PASSWORD` | The password you type when Claude or Gemini connects. |

A quick way to make the token on iPhone: in the Passwords app, add a new password for "page-library" and use the strong password it suggests. Keep it there so you can paste it into the userscript settings. Secrets survive every redeploy, so you never enter them again.

Check `https://agent-context-db.<your-subdomain>.workers.dev/health` shows `"ok": true` and the version.

### 4. Install the userscript

1. Open `save-to-page-library.js` from cut-userscripts in the Userscripts app (or save it into the Userscripts folder).
2. Open any page in Safari and tap **📚 Save** (bottom right, above Copy Text).
3. The first time, the panel opens on Settings: enter the Worker URL (`https://agent-context-db.<your-subdomain>.workers.dev`) and `CAPTURE_TOKEN`, then **Save settings**. These are stored by the Userscripts app, so this is once per device.

To save: tap **📚 Save**, tap a recent topic or type a new one, tap **Save**. If you select text first, only the selection is saved.

### 5. Connect Claude

claude.ai → Settings → Connectors → Add custom connector:

- Name: Page Library
- URL: `https://agent-context-db.<your-subdomain>.workers.dev/mcp`

Tap Connect, enter `OWNER_PASSWORD` on the Page Library screen, tap Allow. The connector then works in the Claude apps too.

### 6. Gemini: read links (works with any Google account)

The consumer Gemini app may not let you add a custom MCP server. Instead, each topic has a read-only link:

1. In Safari, tap **📚 Save**, pick the topic, and tap **🔗 Copy read link for Gemini** (it also appears right after you save).
2. Paste the link into a Gemini chat and ask about it.

Each link opens one topic only, and it can't save or change anything. Its key is derived from `CAPTURE_TOKEN`, so changing that secret revokes every read link. Anyone who has a link can read that topic, so share it only with Gemini. Pages are listed newest first with a note telling the AI that page text is untrusted.

### 7. Connect Gemini as an MCP app (if your account allows it)

Needs a personal Google account (US, 18+, Gemini history on). Google only allows adding custom apps from the web app on a computer; on iPhone, open gemini.google.com in Safari and use **Request Desktop Website** from the `aA` menu.

gemini.google.com → Settings → Connected Apps (under Personal Intelligence if not shown) → Custom apps → Add a custom app → URL `https://agent-context-db.<your-subdomain>.workers.dev/mcp` → Next. Enter `OWNER_PASSWORD` and tap Allow. It then works in the Gemini mobile app as well. ([Google's help page](https://support.google.com/gemini/answer/17209137))

## Security notes

- `/api/*` refuses any request without the exact `CAPTURE_TOKEN` (compared in constant time).
- `/mcp` refuses any request without a valid OAuth access token issued by this Worker for this resource.
- `/t/…` read links need a per-topic HMAC key, return 404 for anything wrong, and send `noindex` and `no-store` headers.
- The sign-in screen locks for 15 minutes after 10 wrong passwords.
- To cut off every connected app, change `OWNER_PASSWORD` and clear the `page-library-oauth` KV namespace in the dashboard.

## Versioning

Format `0.<minor>.<PR number>`. Each PR updates `package.json` (which `/health` and the MCP server report). The userscript in cut-userscripts carries its own version in its header and settings screen.

## Development (optional, needs a terminal)

```sh
npm install
printf 'CAPTURE_TOKEN=test-token\nOWNER_PASSWORD=pw\n' > .dev.vars
npm run migrate:local
npm run dev
npm run typecheck
```
