# AI News Myanmar — Zero-Cost Automated Burmese News & TTS Portal

A complete, production-ready, zero-cost AI News Aggregation, Burmese Translation, Microsoft Text-to-Speech (TTS), Telegram Approval, and Web Publishing system running entirely on **Cloudflare (Pages, Workers, D1, R2)** and **GitHub Actions**.

---

## Architecture Overview

1. **Automation Pipeline (`automation/` + `.github/workflows/news_pipeline.yml`)**: Runs every 30 minutes on GitHub Actions Free Tier. Scrapes 10 international RSS feeds, keeps articles published within the last 12 hours, deduplicates via SHA-256 URL hashes and 24-hour headline context, filters and translates into natural Burmese journalistic prose using **Gemini 2.5 Flash** with round-robin multi-key rotation, synthesizes Burmese MP3 audio with Microsoft **`edge-tts`** (`my-MM-NilarNeural`), uploads MP3s to **Cloudflare R2**, and submits drafts to the Worker.
2. **Backend API & Telegram Bot (`worker/`)**: Zero-dependency **Cloudflare Worker** backed by **Cloudflare D1** (SQLite). Sends formatted Burmese previews with inline `✅ Approve & Publish` and `❌ Reject` buttons to your Telegram Admin chat and serves public paginated JSON endpoints.
3. **Frontend Portal (`frontend/`)**: Responsive dark-mode Burmese news portal hosted on **Cloudflare Pages** with `Noto Sans Myanmar` typography, category tabs, debounced search, pagination, single-active HTML5 audio playback, and a full-article reader modal.

---

## Step-by-Step Deployment Guide

### 1. Prerequisites
- A free [Cloudflare](https://dash.cloudflare.com/) account with your custom domain already added.
- A [GitHub](https://github.com/) repository containing this `ai-news-portal` project.
- Node.js 18+ and Wrangler CLI installed locally:
  ```bash
  npm install -g wrangler
  wrangler login
  ```
- A Telegram Bot token from [@BotFather](https://t.me/BotFather) and your numeric Telegram User ID from [@userinfobot](https://t.me/userinfobot).
- 10+ free Google AI Studio API keys from [aistudio.google.com](https://aistudio.google.com/apikey) (comma-separated).

---

### 2. Create Cloudflare D1 Database & Apply Schema
```bash
cd worker
wrangler d1 create ai-news-portal-db
```
Copy the `database_id` UUID printed by Wrangler and paste it into `worker/wrangler.toml` under `[[d1_databases]]`.

Apply the SQLite schema to your remote D1 database:
```bash
wrangler d1 execute ai-news-portal-db --remote --file=./schema.sql
```

---

### 3. Create Cloudflare R2 Bucket, Public Custom Domain & API Tokens
1. In the **Cloudflare Dashboard**, go to **R2 Object Storage → Create bucket** and name it `ai-news-audio`.
2. Open the `ai-news-audio` bucket → **Settings → Public access → Custom Domains → Connect Domain**.
3. Enter your audio subdomain (e.g., `audio.yourdomain.com`) and confirm. Cloudflare automatically provisions the DNS record and TLS certificate.
4. Go to **R2 → Manage R2 API Tokens → Create API token**:
   - Permissions: **Object Read & Write** scoped to `ai-news-audio`.
   - Save the **Access Key ID**, **Secret Access Key**, and **S3 Endpoint URL** (`https://<ACCOUNT_ID>.r2.cloudflarestorage.com`).

---

### 4. Deploy Cloudflare Worker, Add Secrets & Register Telegram Webhook
From the `worker/` directory, deploy the Worker:
```bash
wrangler deploy
```
Note your deployed Worker URL (e.g., `https://ai-news-portal-api.<your-subdomain>.workers.dev`).

Set the four required Worker secrets:
```bash
wrangler secret put API_SECRET
wrangler secret put TELEGRAM_BOT_TOKEN
wrangler secret put ADMIN_CHAT_ID
wrangler secret put TELEGRAM_WEBHOOK_SECRET
```
*(Generate strong random hex strings for `API_SECRET` and `TELEGRAM_WEBHOOK_SECRET` using `openssl rand -hex 32`.)*

Register your Telegram Bot webhook with the secret token header:
```bash
curl -X POST "https://api.telegram.org/bot<YOUR_TELEGRAM_BOT_TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://ai-news-portal-api.<your-subdomain>.workers.dev/webhook/telegram",
    "secret_token": "<YOUR_TELEGRAM_WEBHOOK_SECRET>",
    "allowed_updates": ["callback_query"]
  }'
```
Verify the webhook response returns `"ok": true`.

---

### 5. Configure GitHub Repository Secrets & Enable GitHub Actions
In your GitHub repository, navigate to **Settings → Secrets and variables → Actions → New repository secret** and add:

| Secret Name | Example Value |
| --- | --- |
| `GEMINI_API_KEYS` | `AIzaSyKey1,AIzaSyKey2,...,AIzaSyKey10` |
| `WORKER_BASE_URL` | `https://ai-news-portal-api.<your-subdomain>.workers.dev` |
| `API_SECRET` | Same `API_SECRET` set in Cloudflare Worker |
| `R2_ENDPOINT_URL` | `https://<ACCOUNT_ID>.r2.cloudflarestorage.com` |
| `R2_ACCESS_KEY_ID` | Your R2 API Access Key ID |
| `R2_SECRET_ACCESS_KEY` | Your R2 API Secret Access Key |
| `R2_BUCKET_NAME` | `ai-news-audio` |
| `R2_PUBLIC_URL` | `https://audio.yourdomain.com` |
| `TTS_VOICE` | `my-MM-NilarNeural` (or `my-MM-ThihaNeural`) |
| `MAX_ARTICLES_PER_RUN` | `8` |

Go to the **Actions** tab in GitHub, select **AI News Aggregation & Burmese TTS Pipeline**, and click **Run workflow** to trigger your first manual test run. Within a minute, new Burmese news drafts with audio links and Approve/Reject buttons will arrive in your Telegram chat.

---

### 6. Deploy Frontend to Cloudflare Pages & Attach Custom Domain
1. Open `frontend/app.js` and update line 7:
   ```js
   const API_BASE_URL = "https://ai-news-portal-api.<your-subdomain>.workers.dev";
   ```
2. Commit and push to GitHub.
3. In **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**:
   - Select your repository.
   - **Framework preset**: `None`
   - **Build command**: *(leave empty)*
   - **Build output directory**: `frontend`
   - Click **Save and Deploy**.
4. Open your Pages project → **Custom domains → Set up a custom domain**, enter your existing Cloudflare domain (e.g., `news.yourdomain.com` or `yourdomain.com`), and click **Activate domain**.
