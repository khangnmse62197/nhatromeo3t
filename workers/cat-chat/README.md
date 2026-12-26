# Nhà Trọ Mèo 3T — Cat Chatbot & Vision Proxy (Cloudflare Worker)

Cloudflare Worker proxy that connects the static website (`https://nhatromeo3t.com/`) — including **Wiki Mèo** photo breed identification and **Cẩm nang** Q&A — to your self-hosted **OmniRoute** instance without exposing `OMNIROUTE_URL` or `OMNIROUTE_API_KEY` to the browser.

## Features

- **Strict Cat & Nhà Trọ Mèo 3T Scope**: Refuses off-topic text and non-cat photos, and guards against prompt injection inside uploaded images.
- **Multimodal Vision Support**: Accepts client-compressed JPEG/PNG/WebP data URLs (`<= 480 KB`) and forwards standard OpenAI `image_url` payloads.
- **Optional Dedicated Vision Model**: Set `OMNIROUTE_VISION_MODEL` in `wrangler.jsonc` if you want image requests routed to a separate vision-capable combo/model; leave empty (`""`) to fall back to `OMNIROUTE_MODEL`.
- **Wiki Ad-Free Mode**: When `mode: "wiki"` is sent from `/wiki-meo/`, replies remain strictly educational and do not promote boarding packages unless explicitly asked.
- **Rate Limits**: Best-effort per-IP limits (20 total requests / 5 min; 8 image requests / 5 min). Pair with Cloudflare Dashboard Rate Limiting Rules in production.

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

- Optional: set `OMNIROUTE_VISION_MODEL` in `wrangler.jsonc` (e.g. to a vision-enabled model/combo in OmniRoute) before deploying.

## 3. Test Locally

Create a local `.dev.vars` file inside `workers/cat-chat/` (gitignored):

```dotenv
OMNIROUTE_URL=https://omni.yourdomain.com/v1
OMNIROUTE_API_KEY=your-omniroute-key
```

Then run:

```bash
npx wrangler dev --port 8787
```

And check `http://localhost:8787/health` (returns `{ "status": "ok", "vision": true, ... }`).
