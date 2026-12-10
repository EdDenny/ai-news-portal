const VALID_CATEGORIES = new Set([
  "Myanmar",
  "World",
  "Politics",
  "Business",
  "Tech",
  "Science",
  "Health",
  "General",
]);

const MYANMAR_OFFSET_MS = 6.5 * 60 * 60 * 1000;
const MAX_JSON_BODY_BYTES = 262144; // 256 KB strict cap

const ALLOWED_ORIGINS = new Set([
  "https://aiupdatenews.org",
  "https://www.aiupdatenews.org",
  "https://mm.aiupdatenews.org",
]);

// Lightweight per-isolate rate limiter (resets automatically per window)
const rateBuckets = new Map();

function checkRateLimit(ip, bucketKey, maxRequests, windowMs) {
  const now = Date.now();
  const key = `${bucketKey}:${ip}`;
  let entry = rateBuckets.get(key);
  if (!entry || now > entry.resetAt) {
    entry = { count: 1, resetAt: now + windowMs };
    rateBuckets.set(key, entry);
    if (rateBuckets.size > 4000) {
      for (const [k, v] of rateBuckets) {
        if (now > v.resetAt) rateBuckets.delete(k);
      }
    }
    return true;
  }
  entry.count += 1;
  return entry.count <= maxRequests;
}

function isTrustedOrigin(origin) {
  if (!origin) return false;
  return (
    ALLOWED_ORIGINS.has(origin) ||
    /^https:\/\/[a-z0-9-]+\.aiupdatenews\.org$/i.test(origin) ||
    /^https:\/\/[a-z0-9-]+\.pages\.dev$/i.test(origin) ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
  );
}

function getCorsHeaders(request) {
  const origin = (request.headers.get("Origin") || "").trim();
  const isTrusted = isTrustedOrigin(origin);
  const isReadOnly = request.method === "GET" || request.method === "HEAD" || request.method === "OPTIONS";

  let allowOrigin = "https://mm.aiupdatenews.org";
  if (isTrusted) {
    allowOrigin = origin;
  } else if (isReadOnly) {
    allowOrigin = "*";
  }

  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-API-Secret, X-Telegram-Bot-Api-Secret-Token",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains; preload",
  "X-Robots-Tag": "noindex, nofollow",
};

function jsonResponse(request, payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...SECURITY_HEADERS,
      ...getCorsHeaders(request),
      ...extraHeaders,
    },
  });
}

function xmlResponse(request, xml, status = 200) {
  return new Response(xml, {
    status,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "X-Robots-Tag": "index, follow",
      ...getCorsHeaders(request),
    },
  });
}

async function readJsonSafely(request) {
  const contentLength = Number(request.headers.get("Content-Length") || "0");
  if (contentLength > MAX_JSON_BODY_BYTES) return null;
  const raw = await request.text();
  if (raw.length > MAX_JSON_BODY_BYTES) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const encoder = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

function escapeHtml(text) {
  if (text === null || text === undefined) return "";
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeXml(text) {
  if (text === null || text === undefined) return "";
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

async function verifyApiSecret(request, env) {
  if (!env.API_SECRET) return false;
  const provided = request.headers.get("X-API-Secret") || "";
  return timingSafeEqual(provided, env.API_SECRET);
}

/* ---------- SSRF-Proof, Source-Stealth Media Proxy (/api/media/:public_id) ---------- */
function isSafeExternalImageUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    const host = u.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      /^(\d{1,3}\.){3}\d{1,3}$/.test(host) ||
      host.includes(":")
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function handleMediaByPublicId(publicId, request, env) {
  const row = await env.DB.prepare(
    "SELECT image_url FROM articles WHERE public_id = ? AND status = 'approved' LIMIT 1"
  )
    .bind(publicId)
    .first();

  const target = (row?.image_url || "").trim();
  if (!target || !isSafeExternalImageUrl(target)) {
    return new Response(null, { status: 404, headers: SECURITY_HEADERS });
  }

  try {
    const upstream = await fetch(target, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
      },
      cf: { cacheTtl: 86400, cacheEverything: true },
    });

    if (!upstream.ok) {
      return new Response(null, { status: 404, headers: SECURITY_HEADERS });
    }

    const contentType = (upstream.headers.get("content-type") || "").toLowerCase();
    if (!contentType.startsWith("image/") && !contentType.includes("octet-stream")) {
      return new Response(null, { status: 415, headers: SECURITY_HEADERS });
    }

    return new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": contentType.startsWith("image/") ? contentType : "image/jpeg",
        "Cache-Control": "public, max-age=86400, s-maxage=86400",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Access-Control-Allow-Origin": "*",
      },
    });
  } catch {
    return new Response(null, { status: 502, headers: SECURITY_HEADERS });
  }
}

/* ---------- Settings & Auto-Retention Helpers ---------- */
async function getSetting(env, key, defaultValue = "") {
  try {
    const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ? LIMIT 1")
      .bind(key)
      .first();
    return row ? String(row.value) : defaultValue;
  } catch {
    return defaultValue;
  }
}

async function setSetting(env, key, value) {
  const nowIso = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  )
    .bind(key, String(value), nowIso)
    .run();
}

async function isAutoApproveEnabled(env) {
  const val = await getSetting(env, "auto_approve", "false");
  return val.toLowerCase() === "true";
}

async function getAutoDeleteDays(env) {
  const raw = await getSetting(env, "auto_delete_days", "0");
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function formatRetentionLabelMm(days) {
  if (!days || days <= 0) return "ပိတ်ထားသည် (OFF)";
  if (days % 30 === 0 && days >= 30) {
    const months = days / 30;
    return `${months} လ (${days} ရက်) ထက်ကျော်လျှင် အလိုအလျောက်ဖျက်မည်`;
  }
  return `${days} ရက်ထက်ကျော်လျှင် အလိုအလျောက်ဖျက်မည်`;
}

function parseRetentionArg(arg) {
  const s = String(arg || "").trim().toLowerCase();
  if (!s) return null;
  if (s === "off" || s === "0" || s === "disable" || s === "none") return 0;

  const dayMatch = s.match(/^(\d{1,4})d?$/);
  if (dayMatch) {
    const d = parseInt(dayMatch[1], 10);
    return d >= 1 && d <= 3650 ? d : null;
  }
  const weekMatch = s.match(/^(\d{1,3})w$/);
  if (weekMatch) {
    const d = parseInt(weekMatch[1], 10) * 7;
    return d >= 1 && d <= 3650 ? d : null;
  }
  const monthMatch = s.match(/^(\d{1,2})m$/);
  if (monthMatch) {
    const d = parseInt(monthMatch[1], 10) * 30;
    return d >= 1 && d <= 3650 ? d : null;
  }
  return null;
}

async function executeAutoCleanup(env) {
  const days = await getAutoDeleteDays(env);
  if (days <= 0) {
    return { enabled: false, days: 0, deleted: 0 };
  }
  const cutoffIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const res = await env.DB.prepare(
    "DELETE FROM articles WHERE COALESCE(published_at, created_at) < ?"
  )
    .bind(cutoffIso)
    .run();
  return {
    enabled: true,
    days,
    deleted: Number(res.meta?.changes || 0),
    cutoff_iso: cutoffIso,
  };
}

async function generateUniquePublicId(env) {
  for (let attempt = 0; attempt < 15; attempt++) {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    const candidate = String(1000000 + (arr[0] % 9000000));
    const exists = await env.DB.prepare(
      "SELECT id FROM articles WHERE public_id = ? LIMIT 1"
    )
      .bind(candidate)
      .first();
    if (!exists) return candidate;
  }
  return String(1000000 + (Date.now() % 9000000));
}

function myanmarDateToUtcRange(dateStr) {
  const m = String(dateStr || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const utcMidnightMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
  if (Number.isNaN(utcMidnightMs)) return null;
  const startUtcMs = utcMidnightMs - MYANMAR_OFFSET_MS;
  const endUtcMs = startUtcMs + 24 * 60 * 60 * 1000;
  return {
    startIso: new Date(startUtcMs).toISOString(),
    endIso: new Date(endUtcMs).toISOString(),
  };
}

function buildTelegramMessageHtml(article, statusFooter = "") {
  const categoryTag = `#${escapeHtml(article.category)}`;
  const idBadge = article.public_id ? `ID: <code>${escapeHtml(article.public_id)}</code>` : "";
  const titleMm = escapeHtml(article.title_mm);
  const summaryMm = escapeHtml(article.summary_mm);

  let message = `${categoryTag}  •  ${idBadge}\n\n`;
  message += `<b>${titleMm}</b>\n\n`;
  message += `${summaryMm}`;

  if (statusFooter) {
    message += `\n\n${statusFooter}`;
  }
  return message;
}

async function callTelegramApi(env, method, body) {
  const url = `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok || !data.ok) {
    console.error(`Telegram API ${method} failed:`, JSON.stringify(data));
  }
  return data;
}

async function sendTelegramAdminReply(env, chatId, htmlText) {
  return callTelegramApi(env, "sendMessage", {
    chat_id: chatId,
    text: htmlText,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  });
}

async function sendDraftToTelegram(env, article, autoPublished = false) {
  const footer = autoPublished ? "⚡ <b>AUTO-PUBLISHED LIVE</b>" : "";
  const text = buildTelegramMessageHtml(article, footer);

  const replyMarkup = autoPublished
    ? {
        inline_keyboard: [
          [{ text: "🗑 Delete from Site", callback_data: `delete_pub:${article.public_id}` }],
        ],
      }
    : {
        inline_keyboard: [
          [
            { text: "✅ Approve & Publish", callback_data: `approve:${article.id}` },
            { text: "❌ Reject", callback_data: `reject:${article.id}` },
          ],
        ],
      };

  const result = await callTelegramApi(env, "sendMessage", {
    chat_id: env.ADMIN_CHAT_ID,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: replyMarkup,
  });

  if (result?.ok && result?.result?.message_id) {
    return result.result.message_id;
  }
  return null;
}

async function handleCheckUrl(request, env) {
  if (!(await verifyApiSecret(request, env))) {
    return jsonResponse(request, { error: "Unauthorized" }, 401);
  }
  const body = await readJsonSafely(request);
  if (!body) return jsonResponse(request, { error: "Invalid JSON body" }, 400);

  const urlHash = typeof body.url_hash === "string" ? body.url_hash.trim() : "";
  if (!urlHash) return jsonResponse(request, { error: "Missing url_hash" }, 400);

  const existing = await env.DB.prepare(
    "SELECT id, public_id, status FROM articles WHERE url_hash = ? LIMIT 1"
  )
    .bind(urlHash)
    .first();

  const recentRows = await env.DB.prepare(
    `SELECT title_en FROM articles
     WHERE created_at >= datetime('now', '-24 hours')
     ORDER BY created_at DESC LIMIT 150`
  ).all();

  const recentTitles = (recentRows.results || []).map((r) => r.title_en).filter(Boolean);
  return jsonResponse(request, {
    exists: Boolean(existing),
    status: existing ? existing.status : null,
    recent_titles: recentTitles,
  });
}

async function handleCreateDraft(request, env) {
  if (!(await verifyApiSecret(request, env))) {
    return jsonResponse(request, { error: "Unauthorized" }, 401);
  }
  const body = await readJsonSafely(request);
  if (!body) return jsonResponse(request, { error: "Invalid JSON body" }, 400);

  const requiredFields = [
    "url_hash",
    "source_url",
    "source_name",
    "category",
    "title_en",
    "title_mm",
    "summary_mm",
    "content_mm",
  ];
  for (const field of requiredFields) {
    if (!body[field] || typeof body[field] !== "string" || !body[field].trim()) {
      return jsonResponse(request, { error: `Missing or invalid field: ${field}` }, 400);
    }
  }

  const category = VALID_CATEGORIES.has(body.category.trim()) ? body.category.trim() : "General";
  const urlHash = body.url_hash.trim();

  const duplicate = await env.DB.prepare(
    "SELECT id, public_id, status FROM articles WHERE url_hash = ? LIMIT 1"
  )
    .bind(urlHash)
    .first();

  if (duplicate) {
    return jsonResponse(
      request,
      {
        duplicate: true,
        id: duplicate.id,
        public_id: duplicate.public_id,
        status: duplicate.status,
      },
      200
    );
  }

  const publicId = await generateUniquePublicId(env);
  const autoApprove = await isAutoApproveEnabled(env);
  const status = autoApprove ? "approved" : "pending";
  const publishedAt = autoApprove ? new Date().toISOString() : null;

  const insertResult = await env.DB.prepare(
    `INSERT INTO articles (
      public_id, url_hash, source_url, source_name, category,
      title_en, title_mm, summary_mm, content_mm, image_url,
      view_count, status, published_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
  )
    .bind(
      publicId,
      urlHash,
      body.source_url.trim(),
      body.source_name.trim(),
      category,
      body.title_en.trim(),
      body.title_mm.trim(),
      body.summary_mm.trim(),
      body.content_mm.trim(),
      body.image_url ? String(body.image_url).trim() : null,
      status,
      publishedAt
    )
    .run();

  const articleId = insertResult.meta?.last_row_id;
  const article = {
    id: articleId,
    public_id: publicId,
    category,
    title_mm: body.title_mm.trim(),
    summary_mm: body.summary_mm.trim(),
  };

  const telegramMessageId = await sendDraftToTelegram(env, article, autoApprove);
  if (telegramMessageId) {
    await env.DB.prepare("UPDATE articles SET telegram_message_id = ? WHERE id = ?")
      .bind(telegramMessageId, articleId)
      .run();
  }

  return jsonResponse(
    request,
    {
      id: articleId,
      public_id: publicId,
      status,
      auto_approved: autoApprove,
      telegram_message_id: telegramMessageId,
    },
    201
  );
}

async function handleSaveFacts(request, env) {
  if (!(await verifyApiSecret(request, env))) {
    return jsonResponse(request, { error: "Unauthorized" }, 401);
  }
  const body = await readJsonSafely(request);
  if (!body) return jsonResponse(request, { error: "Invalid JSON body" }, 400);

  const facts = Array.isArray(body.facts) ? body.facts : [];
  const validFacts = facts
    .map((f) => ({
      fact_mm: typeof f?.fact_mm === "string" ? f.fact_mm.trim() : "",
      fact_en: typeof f?.fact_en === "string" ? f.fact_en.trim() : "",
      category: VALID_CATEGORIES.has(String(f?.category || "").trim())
        ? String(f.category).trim()
        : "General",
    }))
    .filter((f) => f.fact_mm.length >= 10 && f.fact_en.length >= 10)
    .slice(0, 12);

  if (!validFacts.length) {
    return jsonResponse(request, { error: "No valid facts provided" }, 400);
  }

  const nowIso = new Date().toISOString();
  await env.DB.prepare("DELETE FROM news_facts").run();

  for (const item of validFacts) {
    await env.DB.prepare(
      "INSERT INTO news_facts (fact_mm, fact_en, category, created_at) VALUES (?, ?, ?, ?)"
    )
      .bind(item.fact_mm, item.fact_en, item.category, nowIso)
      .run();
  }

  return jsonResponse(request, { success: true, count: validFacts.length, updated_at: nowIso }, 201);
}

async function handleGetFacts(request, env) {
  const rows = await env.DB.prepare(
    "SELECT id, fact_mm, fact_en, category, created_at FROM news_facts ORDER BY id ASC LIMIT 12"
  ).all();

  const facts = rows.results || [];
  const updatedAt = facts.length ? facts[0].created_at : null;
  return jsonResponse(
    request,
    { facts, updated_at: updatedAt },
    200,
    { "Cache-Control": "public, max-age=60" }
  );
}

async function handleIncrementView(identifier, request, env) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (!checkRateLimit(ip, "view", 40, 60000)) {
    return jsonResponse(request, { ok: true }, 200);
  }
  const isSevenDigit = /^\d{7}$/.test(identifier);
  const query = isSevenDigit
    ? "UPDATE articles SET view_count = view_count + 1 WHERE public_id = ? AND status = 'approved'"
    : "UPDATE articles SET view_count = view_count + 1 WHERE id = ? AND status = 'approved'";
  const param = isSevenDigit ? identifier : Number(identifier);

  await env.DB.prepare(query).bind(param).run();
  return jsonResponse(request, { ok: true });
}

async function handleAdminCleanup(request, env) {
  if (!(await verifyApiSecret(request, env))) {
    return jsonResponse(request, { error: "Unauthorized" }, 401);
  }
  const result = await executeAutoCleanup(env);
  return jsonResponse(request, result, 200);
}

async function handleAdminTelegramCommand(message, env) {
  const fromId = String(message.from?.id ?? "");
  const adminId = String(env.ADMIN_CHAT_ID ?? "");
  const chatId = message.chat?.id;
  const text = (message.text || "").trim();

  if (!adminId || fromId !== adminId || !chatId || !text.startsWith("/")) {
    return;
  }

  const parts = text.split(/\s+/);
  const cmd = parts[0].split("@")[0].toLowerCase();

  if (cmd === "/start" || cmd === "/help") {
    const [autoOn, retentionDays] = await Promise.all([
      isAutoApproveEnabled(env),
      getAutoDeleteDays(env),
    ]);
    const modeLabel = autoOn ? "⚡ Auto-Approve (ON)" : "✋ Manual Approve (OFF)";
    const helpMsg =
      `<b>Update News Myanmar — Admin Commands</b>\n` +
      `Approve စနစ်: <b>${modeLabel}</b>\n` +
      `Auto-Delete: <b>${escapeHtml(formatRetentionLabelMm(retentionDays))}</b>\n\n` +
      `<b>⚡ Auto-Approve စနစ်</b>\n` +
      `• <code>/auto_on</code> — သတင်းအသစ်ဝင်တာနဲ့ Site မှာ တန်းတင်မည်\n` +
      `• <code>/auto_off</code> — Admin ကိုယ်တိုင် Approve နှိပ်မှ တင်မည်\n\n` +
      `<b>🧹 Auto-Delete (သတင်းဟောင်း ပုံမှန်အလိုအလျောက်ဖျက်ရန်)</b>\n` +
      `• <code>/autodelete 7d</code> — ၇ ရက်ထက်ကျော်သော သတင်းများ ပုံမှန်ဖျက်မည်\n` +
      `• <code>/autodelete 1m</code> — ၁ လ (ရက် ၃၀) ထက်ကျော်သော သတင်းများ ပုံမှန်ဖျက်မည်\n` +
      `• <code>/autodelete 3m</code> — ၃ လ (ရက် ၉၀) ထက်ကျော်သော သတင်းများ ပုံမှန်ဖျက်မည်\n` +
      `• <code>/autodelete off</code> — Auto-Delete ပိတ်မည်\n\n` +
      `<b>👁 View Count နှင့် စာရင်းချုပ်</b>\n` +
      `• <code>/views</code> — လူကြည့်အများဆုံး သတင်း ၁၅ ပုဒ် View Count ကြည့်ရန်\n` +
      `• <code>/views 1234567</code> — ID ၇ လုံးဖြင့် သတင်း ၁ ပုဒ် View Count ကြည့်ရန်\n` +
      `• <code>/stats</code> — သတင်းအရေအတွက်နှင့် စုစုပေါင်း Views ကြည့်ရန်\n\n` +
      `<b>🗑 သတင်းဖျက်ရန်</b>\n` +
      `• <code>/delete 1234567</code> — ID ၇ လုံးဖြင့် ၁ ပုဒ်ဖျက်ရန်\n` +
      `• <code>/delete_date 2026-12-09</code> — သတ်မှတ်ရက်တစ်ရက်လုံး ဖျက်ရန်\n` +
      `• <code>/delete_before 2026-12-01</code> — သတ်မှတ်ရက်မတိုင်မီ သတင်းဟောင်းအားလုံး ဖျက်ရန်\n` +
      `• <code>/delete_range 2026-12-01 2026-12-05</code> — ရက်အပိုင်းအခြားအလိုက် ဖျက်ရန်\n` +
      `• <code>/delete_all confirm</code> — Site ထဲရှိ သတင်းအားလုံး ဖျက်ရန်`;
    await sendTelegramAdminReply(env, chatId, helpMsg);
    return;
  }

  if (cmd === "/autodelete") {
    if (!parts[1]) {
      const currentDays = await getAutoDeleteDays(env);
      await sendTelegramAdminReply(
        env,
        chatId,
        `🧹 <b>လက်ရှိ Auto-Delete စနစ်</b>\n${escapeHtml(formatRetentionLabelMm(currentDays))}\n\nပြောင်းလဲရန် ဥပမာ:\n• <code>/autodelete 7d</code> (၇ ရက်)\n• <code>/autodelete 1m</code> (၁ လ)\n• <code>/autodelete 3m</code> (၃ လ)\n• <code>/autodelete off</code> (ပိတ်ရန်)`
      );
      return;
    }

    const parsedDays = parseRetentionArg(parts[1]);
    if (parsedDays === null) {
      await sendTelegramAdminReply(
        env,
        chatId,
        `⚠️ ပုံစံမှားနေပါသည်။ ဥပမာ — <code>/autodelete 7d</code>, <code>/autodelete 1m</code>, <code>/autodelete 3m</code>, သို့မဟုတ် <code>/autodelete off</code> လို့ ရိုက်ပါ။`
      );
      return;
    }

    await setSetting(env, "auto_delete_days", String(parsedDays));
    if (parsedDays === 0) {
      await sendTelegramAdminReply(env, chatId, `🧹 <b>Auto-Delete ပိတ်ပြီးပါပြီ။</b> သတင်းဟောင်းများကို အလိုအလျောက် မဖျက်တော့ပါ။`);
      return;
    }

    const cleanupRes = await executeAutoCleanup(env);
    await sendTelegramAdminReply(
      env,
      chatId,
      `🧹 <b>Auto-Delete သတ်မှတ်ပြီးပါပြီ။</b>\n\n` +
        `📌 စည်းကမ်း: <b>${escapeHtml(formatRetentionLabelMm(parsedDays))}</b>\n` +
        `🗑 ယခုချက်ချင်း ဖျက်ပြီးသော သတင်းဟောင်း: <b>${cleanupRes.deleted}</b> ပုဒ်\n\n` +
        `နောက်ပိုင်း နာရီဝက်တိုင်း သတ်မှတ်ရက်ကျော်တဲ့ သတင်းဟောင်းတွေကို အလိုအလျောက် ရှင်းလင်းပေးသွားပါမယ်။`
    );
    return;
  }

  if (cmd === "/auto_on") {
    await setSetting(env, "auto_approve", "true");
    await sendTelegramAdminReply(
      env,
      chatId,
      `⚡ <b>Auto-Approve ဖွင့်ပြီးပါပြီ။</b>\n\nနောက်ထပ်ဝင်လာမယ့် သတင်းအသစ်တွေကို Website မှာ အလိုအလျောက် တန်းတင်ပေးပြီး Telegram မှာ Delete ခလုတ်နဲ့ အသိပေးပါမယ်။\n\nပြန်ပိတ်ချင်ရင် <code>/auto_off</code> ရိုက်ပါ။`
    );
    return;
  }

  if (cmd === "/auto_off") {
    await setSetting(env, "auto_approve", "false");
    await sendTelegramAdminReply(
      env,
      chatId,
      `✋ <b>Manual Approve ပြန်ပြောင်းပြီးပါပြီ။</b>\n\nသတင်းအသစ်တွေကို Admin Approve နှိပ်မှ Website မှာ တင်ပါမယ်။`
    );
    return;
  }

  if (cmd === "/stats") {
    const [statusRows, viewRow, autoOn, retentionDays] = await Promise.all([
      env.DB.prepare("SELECT status, COUNT(*) AS cnt FROM articles GROUP BY status").all(),
      env.DB.prepare("SELECT COALESCE(SUM(view_count), 0) AS total_views FROM articles WHERE status = 'approved'").first(),
      isAutoApproveEnabled(env),
      getAutoDeleteDays(env),
    ]);
    const counts = { approved: 0, pending: 0, rejected: 0 };
    for (const r of statusRows.results || []) counts[r.status] = Number(r.cnt || 0);
    const total = counts.approved + counts.pending + counts.rejected;
    const totalViews = Number(viewRow?.total_views || 0);
    const modeLabel = autoOn ? "⚡ Auto-Approve (ON)" : "✋ Manual Approve (OFF)";

    await sendTelegramAdminReply(
      env,
      chatId,
      `<b>📊 Update News Myanmar — စာရင်းချုပ်</b>\n\n` +
        `⚙️ Approve: <b>${modeLabel}</b>\n` +
        `🧹 Auto-Delete: <b>${escapeHtml(formatRetentionLabelMm(retentionDays))}</b>\n` +
        `✅ Published: <b>${counts.approved}</b>\n` +
        `⏳ Pending: <b>${counts.pending}</b>\n` +
        `❌ Rejected: <b>${counts.rejected}</b>\n` +
        `📁 စုစုပေါင်းသတင်း: <b>${total}</b>\n` +
        `👁 စုစုပေါင်း Views: <b>${totalViews.toLocaleString("en-US")}</b>`
    );
    return;
  }

  if (cmd === "/views") {
    const targetId = (parts[1] || "").replace(/^#/, "").trim();
    if (targetId) {
      if (!/^\d{7}$/.test(targetId)) {
        await sendTelegramAdminReply(env, chatId, `⚠️ ဂဏန်း ၇ လုံး ID ထည့်ပါ။ ဥပမာ: <code>/views 4829104</code>`);
        return;
      }
      const row = await env.DB.prepare(
        "SELECT public_id, category, title_mm, view_count, status FROM articles WHERE public_id = ? LIMIT 1"
      )
        .bind(targetId)
        .first();
      if (!row) {
        await sendTelegramAdminReply(env, chatId, `❌ ID <code>${targetId}</code> ဖြင့် သတင်း မတွေ့ရှိပါ။`);
        return;
      }
      await sendTelegramAdminReply(
        env,
        chatId,
        `👁 <b>သတင်း View Count အသေးစိတ်</b>\n\n` +
          `🆔 ID: <code>${escapeHtml(row.public_id)}</code>\n` +
          `📂 Category: #${escapeHtml(row.category)}\n` +
          `👀 Views: <b>${Number(row.view_count || 0).toLocaleString("en-US")}</b>\n` +
          `📌 Status: ${escapeHtml(row.status)}\n\n` +
          `<b>${escapeHtml(row.title_mm)}</b>`
      );
      return;
    }

    const topRows = await env.DB.prepare(
      `SELECT public_id, title_mm, view_count
       FROM articles
       WHERE status = 'approved'
       ORDER BY view_count DESC, published_at DESC
       LIMIT 15`
    ).all();

    const items = topRows.results || [];
    if (!items.length) {
      await sendTelegramAdminReply(env, chatId, `📭 Published သတင်း မရှိသေးပါ။`);
      return;
    }

    const lines = items.map((r, idx) => {
      const shortTitle = r.title_mm.length > 52 ? `${r.title_mm.slice(0, 52)}...` : r.title_mm;
      return `${idx + 1}. <b>${Number(r.view_count || 0).toLocaleString("en-US")} views</b> • <code>${escapeHtml(r.public_id)}</code>\n    ${escapeHtml(shortTitle)}`;
    });

    await sendTelegramAdminReply(
      env,
      chatId,
      `<b>👁 လူကြည့်အများဆုံး သတင်းများ (Top ${items.length})</b>\n\n${lines.join("\n\n")}`
    );
    return;
  }

  if (cmd === "/delete" || cmd === "/del") {
    const targetId = (parts[1] || "").replace(/^#/, "").trim();
    if (!/^\d{7}$/.test(targetId)) {
      await sendTelegramAdminReply(env, chatId, `⚠️ ဂဏန်း ၇ လုံး ID ထည့်ပါ။ ဥပမာ: <code>/delete 4829104</code>`);
      return;
    }
    const row = await env.DB.prepare("SELECT id, title_mm FROM articles WHERE public_id = ? LIMIT 1")
      .bind(targetId)
      .first();
    if (!row) {
      await sendTelegramAdminReply(env, chatId, `❌ ID <code>${targetId}</code> ဖြင့် သတင်း မတွေ့ရှိပါ။`);
      return;
    }
    await env.DB.prepare("DELETE FROM articles WHERE public_id = ?").bind(targetId).run();
    await sendTelegramAdminReply(env, chatId, `🗑 <b>ဖျက်ပြီးပါပြီ</b>\nID: <code>${targetId}</code>\n${escapeHtml(row.title_mm)}`);
    return;
  }

  if (cmd === "/delete_date") {
    const range = myanmarDateToUtcRange(parts[1]);
    if (!range) {
      await sendTelegramAdminReply(env, chatId, `⚠️ YYYY-MM-DD ပုံစံထည့်ပါ။ ဥပမာ: <code>/delete_date 2026-12-09</code>`);
      return;
    }
    const res = await env.DB.prepare(
      "DELETE FROM articles WHERE COALESCE(published_at, created_at) >= ? AND COALESCE(published_at, created_at) < ?"
    )
      .bind(range.startIso, range.endIso)
      .run();
    await sendTelegramAdminReply(env, chatId, `🗑 <b>${escapeHtml(parts[1])}</b> ရက်နေ့က သတင်း <b>${Number(res.meta?.changes || 0)}</b> ပုဒ် ဖျက်ပြီးပါပြီ။`);
    return;
  }

  if (cmd === "/delete_before") {
    const range = myanmarDateToUtcRange(parts[1]);
    if (!range) {
      await sendTelegramAdminReply(env, chatId, `⚠️ YYYY-MM-DD ပုံစံထည့်ပါ။ ဥပမာ: <code>/delete_before 2026-12-01</code>`);
      return;
    }
    const res = await env.DB.prepare("DELETE FROM articles WHERE COALESCE(published_at, created_at) < ?")
      .bind(range.startIso)
      .run();
    await sendTelegramAdminReply(env, chatId, `🗑 <b>${escapeHtml(parts[1])}</b> မတိုင်မီ သတင်းဟောင်း <b>${Number(res.meta?.changes || 0)}</b> ပုဒ် ဖျက်ပြီးပါပြီ။`);
    return;
  }

  if (cmd === "/delete_range") {
    const startRange = myanmarDateToUtcRange(parts[1]);
    const endRange = myanmarDateToUtcRange(parts[2]);
    if (!startRange || !endRange) {
      await sendTelegramAdminReply(env, chatId, `⚠️ စရက်နှင့် ဆုံးရက်ထည့်ပါ။ ဥပမာ: <code>/delete_range 2026-12-01 2026-12-05</code>`);
      return;
    }
    const res = await env.DB.prepare(
      "DELETE FROM articles WHERE COALESCE(published_at, created_at) >= ? AND COALESCE(published_at, created_at) < ?"
    )
      .bind(startRange.startIso, endRange.endIso)
      .run();
    await sendTelegramAdminReply(env, chatId, `🗑 <b>${escapeHtml(parts[1])}</b> မှ <b>${escapeHtml(parts[2])}</b> အတွင်း သတင်း <b>${Number(res.meta?.changes || 0)}</b> ပုဒ် ဖျက်ပြီးပါပြီ။`);
    return;
  }

  if (cmd === "/delete_all") {
    if ((parts[1] || "").toLowerCase() !== "confirm") {
      await sendTelegramAdminReply(
        env,
        chatId,
        `⚠️ သတင်းအားလုံးကို အပြီးတိုင် ဖျက်မှာ သေချာရင် <code>/delete_all confirm</code> လို့ ရိုက်ပို့ပါ။`
      );
      return;
    }
    const res = await env.DB.prepare("DELETE FROM articles").run();
    await sendTelegramAdminReply(
      env,
      chatId,
      `🗑 Site ထဲရှိ သတင်းအားလုံး (<b>${Number(res.meta?.changes || 0)}</b> ပုဒ်) ကို အပြီးတိုင် ဖျက်ပြီးပါပြီ။`
    );
  }
}

async function handleTelegramWebhook(request, env) {
  if (env.TELEGRAM_WEBHOOK_SECRET) {
    const tokenHeader = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
    if (!(await timingSafeEqual(tokenHeader, env.TELEGRAM_WEBHOOK_SECRET))) {
      return jsonResponse(request, { error: "Forbidden" }, 403);
    }
  }

  const update = await readJsonSafely(request);
  if (!update) return jsonResponse(request, { error: "Invalid JSON" }, 400);

  if (update?.message?.text) {
    await handleAdminTelegramCommand(update.message, env);
    return jsonResponse(request, { ok: true });
  }

  const callbackQuery = update?.callback_query;
  if (!callbackQuery) return jsonResponse(request, { ok: true });

  const fromId = String(callbackQuery.from?.id ?? "");
  const adminId = String(env.ADMIN_CHAT_ID ?? "");
  if (!adminId || fromId !== adminId) {
    await callTelegramApi(env, "answerCallbackQuery", {
      callback_query_id: callbackQuery.id,
      text: "Unauthorized action.",
      show_alert: true,
    });
    return jsonResponse(request, { ok: true });
  }

  const chatId = callbackQuery.message?.chat?.id;
  const messageId = callbackQuery.message?.message_id;
  const dataStr = String(callbackQuery.data || "");

  const delPubMatch = dataStr.match(/^delete_pub:(\d{7})$/);
  if (delPubMatch) {
    const pubId = delPubMatch[1];
    const row = await env.DB.prepare(
      "SELECT public_id, category, title_mm, summary_mm FROM articles WHERE public_id = ? LIMIT 1"
    )
      .bind(pubId)
      .first();

    if (!row) {
      await callTelegramApi(env, "answerCallbackQuery", {
        callback_query_id: callbackQuery.id,
        text: "Already deleted.",
      });
      return jsonResponse(request, { ok: true });
    }

    await env.DB.prepare("DELETE FROM articles WHERE public_id = ?").bind(pubId).run();
    await callTelegramApi(env, "answerCallbackQuery", {
      callback_query_id: callbackQuery.id,
      text: `Deleted ID ${pubId}`,
    });

    if (chatId && messageId) {
      await callTelegramApi(env, "editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text: buildTelegramMessageHtml(row, "🗑 <b>DELETED FROM SITE</b>"),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        reply_markup: { inline_keyboard: [] },
      });
    }
    return jsonResponse(request, { ok: true });
  }

  const match = dataStr.match(/^(approve|reject):(\d+)$/);
  if (!match) {
    await callTelegramApi(env, "answerCallbackQuery", {
      callback_query_id: callbackQuery.id,
      text: "Invalid callback command.",
    });
    return jsonResponse(request, { ok: true });
  }

  const action = match[1];
  const articleId = Number(match[2]);

  const article = await env.DB.prepare(
    "SELECT id, public_id, category, title_mm, summary_mm, status FROM articles WHERE id = ? LIMIT 1"
  )
    .bind(articleId)
    .first();

  if (!article) {
    await callTelegramApi(env, "answerCallbackQuery", {
      callback_query_id: callbackQuery.id,
      text: "Article not found.",
      show_alert: true,
    });
    return jsonResponse(request, { ok: true });
  }

  let statusFooter = "";
  let toastText = "";

  if (action === "approve") {
    const nowIso = new Date().toISOString();
    await env.DB.prepare(
      "UPDATE articles SET status = 'approved', published_at = COALESCE(published_at, ?) WHERE id = ?"
    )
      .bind(nowIso, articleId)
      .run();

    statusFooter = "✅ <b>APPROVED &amp; PUBLISHED LIVE</b>";
    toastText = "Published to Update News Myanmar!";
  } else {
    await env.DB.prepare("UPDATE articles SET status = 'rejected' WHERE id = ?")
      .bind(articleId)
      .run();
    statusFooter = "❌ <b>REJECTED</b>";
    toastText = "Draft rejected.";
  }

  await callTelegramApi(env, "answerCallbackQuery", {
    callback_query_id: callbackQuery.id,
    text: toastText,
  });

  if (chatId && messageId) {
    await callTelegramApi(env, "editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text: buildTelegramMessageHtml(article, statusFooter),
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup:
        action === "approve"
          ? {
              inline_keyboard: [
                [{ text: "🗑 Delete from Site", callback_data: `delete_pub:${article.public_id}` }],
              ],
            }
          : { inline_keyboard: [] },
    });
  }

  return jsonResponse(request, { ok: true });
}

function sanitizePublicArticleRow(row) {
  return {
    id: row.id,
    public_id: row.public_id,
    category: row.category,
    title_mm: row.title_mm,
    summary_mm: row.summary_mm,
    content_mm: row.content_mm,
    has_image: Boolean(row.image_url && String(row.image_url).trim()),
    published_at: row.published_at,
    created_at: row.created_at,
  };
}

async function handleGetNews(request, env) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (!checkRateLimit(ip, "news", 120, 60000)) {
    return jsonResponse(request, { error: "Too Many Requests" }, 429);
  }

  const url = new URL(request.url);
  const categoriesParam = (url.searchParams.get("categories") || url.searchParams.get("category") || "").trim();
  const search = (url.searchParams.get("search") || "").trim().slice(0, 80);
  const dateParam = (url.searchParams.get("date") || "").trim();
  const dateFrom = (url.searchParams.get("date_from") || "").trim();
  const dateTo = (url.searchParams.get("date_to") || "").trim();
  const sortParam = (url.searchParams.get("sort") || "newest").trim().toLowerCase();

  const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get("limit") || "12", 10) || 12));
  const offset = (page - 1) * limit;

  const conditions = ["status = 'approved'"];
  const params = [];

  if (categoriesParam && categoriesParam.toLowerCase() !== "all") {
    const selected = categoriesParam
      .split(",")
      .map((c) => c.trim())
      .filter((c) => VALID_CATEGORIES.has(c));
    if (selected.length === 1) {
      conditions.push("category = ?");
      params.push(selected[0]);
    } else if (selected.length > 1) {
      conditions.push(`category IN (${selected.map(() => "?").join(", ")})`);
      params.push(...selected);
    }
  }

  if (dateParam) {
    const range = myanmarDateToUtcRange(dateParam);
    if (range) {
      conditions.push("COALESCE(published_at, created_at) >= ? AND COALESCE(published_at, created_at) < ?");
      params.push(range.startIso, range.endIso);
    }
  } else if (dateFrom || dateTo) {
    if (dateFrom) {
      const startR = myanmarDateToUtcRange(dateFrom);
      if (startR) {
        conditions.push("COALESCE(published_at, created_at) >= ?");
        params.push(startR.startIso);
      }
    }
    if (dateTo) {
      const endR = myanmarDateToUtcRange(dateTo);
      if (endR) {
        conditions.push("COALESCE(published_at, created_at) < ?");
        params.push(endR.endIso);
      }
    }
  }

  if (search) {
    const likePattern = `%${search}%`;
    conditions.push("(title_mm LIKE ? OR summary_mm LIKE ? OR content_mm LIKE ? OR public_id = ?)");
    params.push(likePattern, likePattern, likePattern, search.replace(/^#/, ""));
  }

  const whereClause = `WHERE ${conditions.join(" AND ")}`;
  const orderDirection = sortParam === "oldest" ? "ASC" : "DESC";

  const countRow = await env.DB.prepare(`SELECT COUNT(*) AS total FROM articles ${whereClause}`)
    .bind(...params)
    .first();

  const total = Number(countRow?.total || 0);
  const totalPages = Math.max(1, Math.ceil(total / limit));

  const rows = await env.DB.prepare(
    `SELECT
       id, public_id, category,
       title_mm, summary_mm, content_mm,
       image_url, published_at, created_at
     FROM articles
     ${whereClause}
     ORDER BY COALESCE(published_at, created_at) ${orderDirection}, id ${orderDirection}
     LIMIT ? OFFSET ?`
  )
    .bind(...params, limit, offset)
    .all();

  return jsonResponse(request, {
    articles: (rows.results || []).map(sanitizePublicArticleRow),
    total,
    page,
    totalPages,
  });
}

async function handleGetSingleArticle(identifier, request, env) {
  const isSevenDigit = /^\d{7}$/.test(identifier);
  const query = isSevenDigit
    ? `SELECT id, public_id, category, title_mm, summary_mm, content_mm, image_url, published_at, created_at
       FROM articles WHERE public_id = ? AND status = 'approved' LIMIT 1`
    : `SELECT id, public_id, category, title_mm, summary_mm, content_mm, image_url, published_at, created_at
       FROM articles WHERE id = ? AND status = 'approved' LIMIT 1`;

  const article = await env.DB.prepare(query)
    .bind(isSevenDigit ? identifier : Number(identifier))
    .first();

  if (!article) return jsonResponse(request, { error: "Not Found" }, 404);

  const relRes = await env.DB.prepare(
    `SELECT id, public_id, category, title_mm, summary_mm, image_url, published_at, created_at
     FROM articles
     WHERE status = 'approved' AND category = ? AND id != ?
     ORDER BY COALESCE(published_at, created_at) DESC
     LIMIT 4`
  )
    .bind(article.category, article.id)
    .all();

  const related = (relRes.results || []).map((r) => ({
    id: r.id,
    public_id: r.public_id,
    category: r.category,
    title_mm: r.title_mm,
    summary_mm: r.summary_mm,
    has_image: Boolean(r.image_url && String(r.image_url).trim()),
    published_at: r.published_at,
    created_at: r.created_at,
  }));

  return jsonResponse(request, {
    ...sanitizePublicArticleRow(article),
    related,
  });
}

async function handleSitemapXml(request, env) {
  const reqUrl = new URL(request.url);
  const requestedOrigin = (reqUrl.searchParams.get("origin") || "").trim().replace(/\/+$/, "");
  const fallbackBase = (env.SITE_PUBLIC_URL || "https://mm.aiupdatenews.org").trim().replace(/\/+$/, "");
  const siteBase = isTrustedOrigin(requestedOrigin) ? requestedOrigin : fallbackBase;

  const rows = await env.DB.prepare(
    `SELECT public_id, title_mm, category, image_url, COALESCE(published_at, created_at) AS lastmod
     FROM articles
     WHERE status = 'approved'
     ORDER BY COALESCE(published_at, created_at) DESC
     LIMIT 500`
  ).all();

  const nowMs = Date.now();
  const fortyEightHoursMs = 48 * 60 * 60 * 1000;
  const nowIso = new Date(nowMs).toISOString();

  const urls = [
    `  <url>
    <loc>${escapeXml(siteBase)}/</loc>
    <lastmod>${escapeXml(nowIso)}</lastmod>
    <changefreq>hourly</changefreq>
    <priority>1.0</priority>
  </url>`,
  ];

  for (const staticPath of ["/about", "/contact", "/editorial-policy"]) {
    urls.push(`  <url>
    <loc>${escapeXml(`${siteBase}${staticPath}`)}</loc>
    <lastmod>${escapeXml(nowIso)}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.5</priority>
  </url>`);
  }

  for (const cat of VALID_CATEGORIES) {
    urls.push(`  <url>
    <loc>${escapeXml(`${siteBase}/?category=${encodeURIComponent(cat)}`)}</loc>
    <lastmod>${escapeXml(nowIso)}</lastmod>
    <changefreq>hourly</changefreq>
    <priority>0.7</priority>
  </url>`);
  }

  for (const row of rows.results || []) {
    if (!row.public_id) continue;
    const articleLoc = `${siteBase}/article/${row.public_id}`;
    const lastmod = row.lastmod || nowIso;
    const pubMs = Date.parse(lastmod);
    const isFreshNews = !Number.isNaN(pubMs) && nowMs - pubMs <= fortyEightHoursMs;

    let extras = "";
    if (isFreshNews && row.title_mm) {
      extras += `
    <news:news>
      <news:publication>
        <news:name>Update News Myanmar</news:name>
        <news:language>my</news:language>
      </news:publication>
      <news:publication_date>${escapeXml(lastmod)}</news:publication_date>
      <news:title>${escapeXml(row.title_mm)}</news:title>
    </news:news>`;
    }
    if (row.image_url && String(row.image_url).trim()) {
      extras += `
    <image:image>
      <image:loc>${escapeXml(`${siteBase}/media/${row.public_id}`)}</image:loc>
      <image:title>${escapeXml(row.title_mm || "Update News Myanmar")}</image:title>
    </image:image>`;
    }

    urls.push(`  <url>
    <loc>${escapeXml(articleLoc)}</loc>
    <lastmod>${escapeXml(lastmod)}</lastmod>
    <changefreq>daily</changefreq>
    <priority>0.85</priority>${extras}
  </url>`);
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${urls.join("\n")}
</urlset>`;
  return xmlResponse(request, xml, 200);
}

async function handleAdminDeleteById(publicId, request, env) {
  if (!(await verifyApiSecret(request, env))) return jsonResponse(request, { error: "Unauthorized" }, 401);
  const res = await env.DB.prepare("DELETE FROM articles WHERE public_id = ?").bind(publicId).run();
  return jsonResponse(request, { success: true, deleted: Number(res.meta?.changes || 0), public_id: publicId });
}

async function handleAdminDeleteByDate(request, env) {
  if (!(await verifyApiSecret(request, env))) return jsonResponse(request, { error: "Unauthorized" }, 401);
  const url = new URL(request.url);
  const dateParam = (url.searchParams.get("date") || "").trim();
  const beforeParam = (url.searchParams.get("before") || "").trim();
  const fromParam = (url.searchParams.get("from") || "").trim();
  const toParam = (url.searchParams.get("to") || "").trim();

  if (dateParam) {
    const r = myanmarDateToUtcRange(dateParam);
    if (!r) return jsonResponse(request, { error: "Invalid date format" }, 400);
    const res = await env.DB.prepare(
      "DELETE FROM articles WHERE COALESCE(published_at, created_at) >= ? AND COALESCE(published_at, created_at) < ?"
    ).bind(r.startIso, r.endIso).run();
    return jsonResponse(request, { success: true, deleted: Number(res.meta?.changes || 0) });
  }
  if (beforeParam) {
    const r = myanmarDateToUtcRange(beforeParam);
    if (!r) return jsonResponse(request, { error: "Invalid before format" }, 400);
    const res = await env.DB.prepare("DELETE FROM articles WHERE COALESCE(published_at, created_at) < ?")
      .bind(r.startIso).run();
    return jsonResponse(request, { success: true, deleted: Number(res.meta?.changes || 0) });
  }
  if (fromParam && toParam) {
    const startR = myanmarDateToUtcRange(fromParam);
    const endR = myanmarDateToUtcRange(toParam);
    if (!startR || !endR) return jsonResponse(request, { error: "Invalid from/to format" }, 400);
    const res = await env.DB.prepare(
      "DELETE FROM articles WHERE COALESCE(published_at, created_at) >= ? AND COALESCE(published_at, created_at) < ?"
    ).bind(startR.startIso, endR.endIso).run();
    return jsonResponse(request, { success: true, deleted: Number(res.meta?.changes || 0) });
  }
  return jsonResponse(request, { error: "Provide date, before, or from & to query params" }, 400);
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, ...getCorsHeaders(request) } });
    }
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";

    try {
      if (request.method === "GET" && pathname === "/health") {
        return jsonResponse(request, { ok: true });
      }
      const mediaMatch = pathname.match(/^\/api\/media\/(\d{7})$/);
      if (request.method === "GET" && mediaMatch) {
        return await handleMediaByPublicId(mediaMatch[1], request, env);
      }
      if (request.method === "POST" && pathname === "/api/check-url") {
        return await handleCheckUrl(request, env);
      }
      if (request.method === "POST" && pathname === "/api/draft") {
        return await handleCreateDraft(request, env);
      }
      if (request.method === "POST" && pathname === "/api/facts") {
        return await handleSaveFacts(request, env);
      }
      if (request.method === "GET" && pathname === "/api/facts") {
        return await handleGetFacts(request, env);
      }
      if (request.method === "POST" && pathname === "/api/admin/cleanup") {
        return await handleAdminCleanup(request, env);
      }
      if (request.method === "POST" && pathname === "/webhook/telegram") {
        return await handleTelegramWebhook(request, env);
      }
      if (request.method === "GET" && pathname === "/api/news") {
        return await handleGetNews(request, env);
      }
      const viewMatch = pathname.match(/^\/api\/news\/(\d+)\/view$/);
      if (request.method === "POST" && viewMatch) {
        return await handleIncrementView(viewMatch[1], request, env);
      }
      const singleArticleMatch = pathname.match(/^\/api\/news\/(\d+)$/);
      if (request.method === "GET" && singleArticleMatch) {
        return await handleGetSingleArticle(singleArticleMatch[1], request, env);
      }
      if (request.method === "GET" && pathname === "/sitemap.xml") {
        return await handleSitemapXml(request, env);
      }
      const adminDelIdMatch = pathname.match(/^\/api\/admin\/article\/(\d{7})$/);
      if (request.method === "DELETE" && adminDelIdMatch) {
        return await handleAdminDeleteById(adminDelIdMatch[1], request, env);
      }
      if (request.method === "DELETE" && pathname === "/api/admin/articles") {
        return await handleAdminDeleteByDate(request, env);
      }
      return jsonResponse(request, { error: "Not Found" }, 404);
    } catch (err) {
      console.error("Unhandled Worker error:", err);
      return jsonResponse(request, { error: "Internal Server Error" }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      try {
        await executeAutoCleanup(env);
      } catch (err) {
        console.error("Scheduled cleanup error:", err);
      }

      const runUrl = (env.RENDER_RUN_URL || "https://ai-news-automation-hf4z.onrender.com/run").trim();
      const secret = (env.API_SECRET || "").trim();
      if (!runUrl || !secret) return;

      const triggerOnce = async () => {
        const res = await fetch(runUrl, {
          method: "POST",
          headers: {
            "X-API-Secret": secret,
            Accept: "application/json",
          },
        });
        const ct = (res.headers.get("content-type") || "").toLowerCase();
        // Drain/cancel body immediately so large HTML wake-up pages never waste memory
        try {
          if (res.body) await res.body.cancel();
        } catch {
          // Ignore cancel error
        }
        return res.status === 202 || (res.status === 200 && ct.includes("application/json"));
      };

      try {
        const ok = await triggerOnce();
        if (!ok) {
          // Render was asleep; wait 15s for cold start and trigger once more
          await new Promise((r) => setTimeout(r, 15000));
          await triggerOnce();
        }
      } catch (err) {
        console.error("Scheduled Render trigger error:", err);
      }
    })());
  },
};
