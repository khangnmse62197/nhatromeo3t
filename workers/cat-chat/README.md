# Nhà Trọ Mèo 3T — Cat Chatbot Proxy (Cloudflare Worker)

Cloudflare Worker proxy that connects the static website (`https://nhatromeo3t.com/`) to your self-hosted **OmniRoute** instance (via Cloudflare Tunnel) without exposing `OMNIROUTE_URL` or `OMNIROUTE_API_KEY` to the browser.

## 1. Prerequisites

- A Cloudflare account (Free tier: 100,000 requests/day)
- Node.js 18+
- Your OmniRoute Cloudflare Tunnel HTTPS URL (e.g. `https://omni.yourdomain.com/v1`) and OmniRoute API key

## 2. Configure Secrets & Deploy

Run from `workers/cat-chat`:

```bash
cd workers/cat-chat
npx wrangler login
npx wrangler secret put OMNIROUTE_URL
npx wrangler secret put OMNIROUTE_API_KEY
npx wrangler deploy
```

- When prompted for `OMNIROUTE_URL`, enter your Cloudflare Tunnel base URL, e.g. `https://omni.yourdomain.com/v1` (the Worker automatically appends `/chat/completions` if omitted).
- When prompted for `OMNIROUTE_API_KEY`, enter your OmniRoute API key.
- Optional: change `OMNIROUTE_MODEL` in `wrangler.jsonc` from `"auto"` to any specific model or OmniRoute combo name.

## 3. Connect the Static Website

After `npx wrangler deploy`, Cloudflare prints your Worker URL, e.g.:

```text
https://nhatromeo3t-cat-chat.<your-subdomain>.workers.dev
```

Open `chatbot/cat-chat.js` at the repository root and set `API_ENDPOINT`:

```js
const API_ENDPOINT = 'https://nhatromeo3t-cat-chat.<your-subdomain>.workers.dev/api/chat';
```

(Or bind a custom route like `https://chat.nhatromeo3t.com/api/chat` in Cloudflare Dashboard → Workers & Pages → Settings → Domains & Routes.)

## 4. Test Locally

Create a local `.dev.vars` file inside `workers/cat-chat/` (gitignored):

```dotenv
OMNIROUTE_URL=https://omni.yourdomain.com/v1
OMNIROUTE_API_KEY=your-omniroute-key
```

Then run:

```bash
npx wrangler dev --port 8787
```

And check `http://localhost:8787/health`.
