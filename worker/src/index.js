/**
 * Update News Myanmar — Cloudflare Worker Backend & Telegram Admin Bot
 * Features:
 * - 7-digit unique public_id for every article
 * - 8 categories + multi-category filtering + Myanmar-timezone (UTC+6:30) date filtering
 * - Public API hides all original source URLs, source names, and English titles
 * - Instant publish on Telegram approval + async Render TTS audio callback
 * - Telegram Admin Commands: /delete <7-digit-id>, /delete_date <YYYY-MM-DD>,
 *   /delete_before <YYYY-MM-DD>, /delete_range <YYYY-MM-DD> <YYYY-MM-DD>, /stats, /help
 */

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

const MYANMAR_OFFSET_MS = 6.5 * 60 * 60 * 1000; // UTC+6:30

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-API-Secret, X-Telegram-Bot-Api-Secret-Token",
  "Access-Control-Max-Age": "86400",
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
    },
  });
}

async function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") {
    return false;
  }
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

async function verifyApiSecret(request, env) {
  if (!env.API_SECRET) {
    return false;
  }
  const provided = request.headers.get("X-API-Secret") || "";
  return timingSafeEqual(provided, env.API_SECRET);
}

/**
 * Generate a unique 7-digit numeric ID (1000000 - 9999999).
 */
async function generateUniquePublicId(env) {
  for (let attempt = 0; attempt < 15; attempt++) {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    const num = 1000000 + (arr[0] % 9000000);
    const candidate = String(num);
    const exists = await env.DB.prepare(
      "SELECT id FROM articles WHERE public_id = ? LIMIT 1"
    )
      .bind(candidate)
      .first();
    if (!exists) {
      return candidate;
    }
  }
  return String(1000000 + (Date.now() % 9000000));
}

/**
 * Convert a Myanmar local date string (YYYY-MM-DD) into UTC ISO start/end boundaries.
 */
function myanmarDateToUtcRange(dateStr) {
  const m = String(dateStr || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const utcMidnightMs = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  if (Number.isNaN(utcMidnightMs)) return null;

  const startUtcMs = utcMidnightMs - MYANMAR_OFFSET_MS;
  const endUtcMs = startUtcMs + 24 * 60 * 60 * 1000;
  return {
    startIso: new Date(startUtcMs).toISOString(),
    endIso: new Date(endUtcMs).toISOString(),
  };
}

/**
 * Build clean Telegram Admin message (no external source links cluttering preview).
 */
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
  const data = await response.json().catch(() => ({ ok: false }));
  if (!response.ok || !data.ok) {
    console.error(`Telegram API ${method} failed:`, JSON.stringify(data));
  }
  return data;
}

async function sendTelegramAdminReply(env, chatId, htmlText) {
  await callTelegramApi(env, "sendMessage", {
    chat_id: chatId,
    text: htmlText,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  });
}

async function triggerRenderAudioGeneration(env, articleId) {
  const renderUrl = (env.RENDER_AUDIO_URL || "").trim();
  if (!renderUrl || !env.API_SECRET) {
    console.warn("RENDER_AUDIO_URL not configured; skipping async TTS generation.");
    return;
  }
  try {
    const resp = await fetch(renderUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Secret": env.API_SECRET,
      },
      body: JSON.stringify({ article_id: articleId }),
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => "");
      console.error(`Render audio trigger failed (${resp.status}): ${txt}`);
    }
  } catch (err) {
    console.error("Failed to trigger Render audio generation:", err);
  }
}

/**
 * Route 1: POST /api/check-url
 */
async function handleCheckUrl(request, env) {
  if (!(await verifyApiSecret(request, env))) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON payload" }, 400);
  }

  const urlHash = typeof body.url_hash === "string" ? body.url_hash.trim() : "";
  if (!urlHash) {
    return jsonResponse({ error: "Missing required field: url_hash" }, 400);
  }

  const existing = await env.DB.prepare(
    "SELECT id FROM articles WHERE url_hash = ? LIMIT 1"
  )
    .bind(urlHash)
    .first();

  const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const recentResult = await env.DB.prepare(
    `SELECT title_en
     FROM articles
     WHERE created_at >= ?
       AND status IN ('pending', 'approved', 'rejected')
     ORDER BY created_at DESC
     LIMIT 200`
  )
    .bind(sinceIso)
    .all();

  const recentTitles = (recentResult.results || []).map((row) => row.title_en);

  return jsonResponse({
    exists: Boolean(existing),
    recent_titles: recentTitles,
  });
}

/**
 * Route 2: POST /api/draft
 */
async function handleCreateDraft(request, env) {
  if (!(await verifyApiSecret(request, env))) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON payload" }, 400);
  }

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
    if (typeof body[field] !== "string" || !body[field].trim()) {
      return jsonResponse({ error: `Missing or invalid field: ${field}` }, 400);
    }
  }

  const rawCat = body.category.trim();
  const category = VALID_CATEGORIES.has(rawCat) ? rawCat : "General";
  const createdAt = new Date().toISOString();
  const publicId = await generateUniquePublicId(env);
  const imageUrl = typeof body.image_url === "string" && body.image_url.trim() ? body.image_url.trim() : null;
  const audioUrl = typeof body.audio_url === "string" && body.audio_url.trim() ? body.audio_url.trim() : null;

  let insertResult;
  try {
    insertResult = await env.DB.prepare(
      `INSERT INTO articles (
        public_id, url_hash, source_url, source_name, category,
        title_en, title_mm, summary_mm, content_mm,
        image_url, audio_url, status, created_at, published_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, NULL)`
    )
      .bind(
        publicId,
        body.url_hash.trim(),
        body.source_url.trim(),
        body.source_name.trim(),
        category,
        body.title_en.trim(),
        body.title_mm.trim(),
        body.summary_mm.trim(),
        body.content_mm.trim(),
        imageUrl,
        audioUrl,
        createdAt
      )
      .run();
  } catch (err) {
    const message = String(err?.message || err);
    if (message.includes("UNIQUE constraint failed")) {
      return jsonResponse({ error: "Article with this url_hash already exists" }, 409);
    }
    console.error("D1 insert failed:", message);
    return jsonResponse({ error: "Database insert failed" }, 500);
  }

  const insertedId = insertResult.meta?.last_row_id;

  const articleForTelegram = {
    public_id: publicId,
    category,
    title_mm: body.title_mm.trim(),
    summary_mm: body.summary_mm.trim(),
  };

  if (env.TELEGRAM_BOT_TOKEN && env.ADMIN_CHAT_ID) {
    await callTelegramApi(env, "sendMessage", {
      chat_id: env.ADMIN_CHAT_ID,
      text: buildTelegramMessageHtml(articleForTelegram),
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: {
        inline_keyboard: [
          [
            { text: "✅ Approve & Publish", callback_data: `approve:${insertedId}` },
            { text: "❌ Reject", callback_data: `reject:${insertedId}` },
          ],
        ],
      },
    });
  }

  return jsonResponse({ success: true, id: insertedId, public_id: publicId }, 201);
}

/**
 * Route 3: POST /api/article/:id/audio
 */
async function handleAttachAudio(articleId, request, env) {
  if (!(await verifyApiSecret(request, env))) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON payload" }, 400);
  }

  const audioUrl = typeof body.audio_url === "string" ? body.audio_url.trim() : "";
  if (!audioUrl) {
    return jsonResponse({ error: "Missing required field: audio_url" }, 400);
  }

  const res = await env.DB.prepare(
    "UPDATE articles SET audio_url = ? WHERE id = ?"
  )
    .bind(audioUrl, articleId)
    .run();

  if (!res.meta?.changes) {
    return jsonResponse({ error: "Article not found" }, 404);
  }

  return jsonResponse({ success: true, id: articleId, audio_url: audioUrl });
}

/**
 * Handle Telegram Admin text commands (/delete, /delete_date, /delete_before, /delete_range, /stats, /help).
 */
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
    const helpMsg =
      `<b>Update News Myanmar — Admin Commands</b>\n\n` +
      `• <code>/delete 1234567</code> — ID ၇ လုံးဖြင့် သတင်း ၁ ပုဒ်ဖျက်ရန်\n` +
      `• <code>/delete_date 2026-12-08</code> — သတ်မှတ်ရက်တစ်ရက်လုံးက သတင်းများ ဖျက်ရန်\n` +
      `• <code>/delete_before 2026-12-01</code> — သတ်မှတ်ရက်မတိုင်မီ သတင်းအဟောင်းအားလုံး ဖျက်ရန်\n` +
      `• <code>/delete_range 2026-12-01 2026-12-05</code> — ရက်အပိုင်းအခြားအလိုက် ဖျက်ရန်\n` +
      `• <code>/stats</code> — သတင်းအရေအတွက် စာရင်းကြည့်ရန်`;
    await sendTelegramAdminReply(env, chatId, helpMsg);
    return;
  }

  if (cmd === "/stats") {
    const rows = await env.DB.prepare(
      "SELECT status, COUNT(*) AS cnt FROM articles GROUP BY status"
    ).all();
    const counts = { approved: 0, pending: 0, rejected: 0 };
    for (const r of rows.results || []) {
      counts[r.status] = Number(r.cnt || 0);
    }
    const total = counts.approved + counts.pending + counts.rejected;
    await sendTelegramAdminReply(
      env,
      chatId,
      `<b>📊 သတင်းစာရင်းချုပ်</b>\n\n✅ Published: <b>${counts.approved}</b>\n⏳ Pending: <b>${counts.pending}</b>\n❌ Rejected: <b>${counts.rejected}</b>\n📁 စုစုပေါင်း: <b>${total}</b>`
    );
    return;
  }

  if (cmd === "/delete" || cmd === "/del") {
    const targetId = (parts[1] || "").replace(/^#/, "").trim();
    if (!/^\d{7}$/.test(targetId)) {
      await sendTelegramAdminReply(
        env,
        chatId,
        `⚠️ ဂဏန်း ၇ လုံး ID မှန်ကန်စွာ ထည့်ပါ။\nဥပမာ: <code>/delete 4829104</code>`
      );
      return;
    }

    const row = await env.DB.prepare(
      "SELECT id, title_mm FROM articles WHERE public_id = ? LIMIT 1"
    )
      .bind(targetId)
      .first();

    if (!row) {
      await sendTelegramAdminReply(env, chatId, `❌ ID <code>${targetId}</code> ဖြင့် သတင်း မတွေ့ရှိပါ။`);
      return;
    }

    await env.DB.prepare("DELETE FROM articles WHERE public_id = ?").bind(targetId).run();
    await sendTelegramAdminReply(
      env,
      chatId,
      `🗑 <b>ဖျက်ပြီးပါပြီ</b>\nID: <code>${targetId}</code>\n${escapeHtml(row.title_mm)}`
    );
    return;
  }

  if (cmd === "/delete_date") {
    const range = myanmarDateToUtcRange(parts[1]);
    if (!range) {
      await sendTelegramAdminReply(
        env,
        chatId,
        `⚠️ ရက်စွဲပုံစံ YYYY-MM-DD ဖြင့် ထည့်ပါ။\nဥပမာ: <code>/delete_date 2026-12-08</code>`
      );
      return;
    }

    const res = await env.DB.prepare(
      `DELETE FROM articles
       WHERE COALESCE(published_at, created_at) >= ?
         AND COALESCE(published_at, created_at) < ?`
    )
      .bind(range.startIso, range.endIso)
      .run();

    const deleted = Number(res.meta?.changes || 0);
    await sendTelegramAdminReply(
      env,
      chatId,
      `🗑 <b>${escapeHtml(parts[1])}</b> ရက်နေ့က သတင်း <b>${deleted}</b> ပုဒ် ဖျက်ပြီးပါပြီ။`
    );
    return;
  }

  if (cmd === "/delete_before") {
    const range = myanmarDateToUtcRange(parts[1]);
    if (!range) {
      await sendTelegramAdminReply(
        env,
        chatId,
        `⚠️ ရက်စွဲပုံစံ YYYY-MM-DD ဖြင့် ထည့်ပါ။\nဥပမာ: <code>/delete_before 2026-12-01</code>`
      );
      return;
    }

    const res = await env.DB.prepare(
      `DELETE FROM articles WHERE COALESCE(published_at, created_at) < ?`
    )
      .bind(range.startIso)
      .run();

    const deleted = Number(res.meta?.changes || 0);
    await sendTelegramAdminReply(
      env,
      chatId,
      `🗑 <b>${escapeHtml(parts[1])}</b> မတိုင်မီ သတင်းဟောင်း <b>${deleted}</b> ပုဒ် ဖျက်ပြီးပါပြီ။`
    );
    return;
  }

  if (cmd === "/delete_range") {
    const startRange = myanmarDateToUtcRange(parts[1]);
    const endRange = myanmarDateToUtcRange(parts[2]);
    if (!startRange || !endRange) {
      await sendTelegramAdminReply(
        env,
        chatId,
        `⚠️ စရက်နှင့် ဆုံးရက် YYYY-MM-DD ဖြင့် ထည့်ပါ။\nဥပမာ: <code>/delete_range 2026-12-01 2026-12-05</code>`
      );
      return;
    }

    const res = await env.DB.prepare(
      `DELETE FROM articles
       WHERE COALESCE(published_at, created_at) >= ?
         AND COALESCE(published_at, created_at) < ?`
    )
      .bind(startRange.startIso, endRange.endIso)
      .run();

    const deleted = Number(res.meta?.changes || 0);
    await sendTelegramAdminReply(
      env,
      chatId,
      `🗑 <b>${escapeHtml(parts[1])}</b> မှ <b>${escapeHtml(parts[2])}</b> အတွင်း သတင်း <b>${deleted}</b> ပုဒ် ဖျက်ပြီးပါပြီ။`
    );
    return;
  }
}

/**
 * Route 4: POST /webhook/telegram
 */
async function handleTelegramWebhook(request, env, ctx) {
  if (env.TELEGRAM_WEBHOOK_SECRET) {
    const tokenHeader = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
    const isValidToken = await timingSafeEqual(tokenHeader, env.TELEGRAM_WEBHOOK_SECRET);
    if (!isValidToken) {
      return jsonResponse({ error: "Forbidden" }, 403);
    }
  }

  let update;
  try {
    update = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON" }, 400);
  }

  if (update?.message?.text) {
    await handleAdminTelegramCommand(update.message, env);
    return jsonResponse({ ok: true });
  }

  const callbackQuery = update?.callback_query;
  if (!callbackQuery) {
    return jsonResponse({ ok: true });
  }

  const fromId = String(callbackQuery.from?.id ?? "");
  const adminId = String(env.ADMIN_CHAT_ID ?? "");

  if (!adminId || fromId !== adminId) {
    await callTelegramApi(env, "answerCallbackQuery", {
      callback_query_id: callbackQuery.id,
      text: "Unauthorized action.",
      show_alert: true,
    });
    return jsonResponse({ ok: true });
  }

  const data = String(callbackQuery.data || "");
  const match = data.match(/^(approve|reject):(\d+)$/);
  if (!match) {
    await callTelegramApi(env, "answerCallbackQuery", {
      callback_query_id: callbackQuery.id,
      text: "Invalid callback command.",
    });
    return jsonResponse({ ok: true });
  }

  const action = match[1];
  const articleId = Number(match[2]);
  const chatId = callbackQuery.message?.chat?.id;
  const messageId = callbackQuery.message?.message_id;

  const article = await env.DB.prepare(
    "SELECT id, public_id, category, title_mm, summary_mm, audio_url, status FROM articles WHERE id = ? LIMIT 1"
  )
    .bind(articleId)
    .first();

  if (!article) {
    await callTelegramApi(env, "answerCallbackQuery", {
      callback_query_id: callbackQuery.id,
      text: "Article not found in database.",
      show_alert: true,
    });
    return jsonResponse({ ok: true });
  }

  if (action === "approve") {
    const publishedAt = new Date().toISOString();
    await env.DB.prepare(
      "UPDATE articles SET status = 'approved', published_at = ? WHERE id = ?"
    )
      .bind(publishedAt, articleId)
      .run();

    if (!article.audio_url && ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(triggerRenderAudioGeneration(env, articleId));
    }

    await callTelegramApi(env, "answerCallbackQuery", {
      callback_query_id: callbackQuery.id,
      text: "Published live! Generating audio...",
    });

    const footer = article.audio_url
      ? "✅ <b>APPROVED &amp; PUBLISHED LIVE</b>"
      : "✅ <b>APPROVED &amp; PUBLISHED LIVE</b>\n🔊 <i>Generating Burmese audio...</i>";

    if (chatId && messageId) {
      await callTelegramApi(env, "editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text: buildTelegramMessageHtml(article, footer),
        parse_mode: "HTML",
        disable_web_page_preview: true,
        reply_markup: { inline_keyboard: [] },
      });
    }
  } else if (action === "reject") {
    await env.DB.prepare("UPDATE articles SET status = 'rejected' WHERE id = ?")
      .bind(articleId)
      .run();

    await callTelegramApi(env, "answerCallbackQuery", {
      callback_query_id: callbackQuery.id,
      text: "Article rejected",
    });

    if (chatId && messageId) {
      const delRes = await callTelegramApi(env, "deleteMessage", {
        chat_id: chatId,
        message_id: messageId,
      });

      if (!delRes.ok) {
        await callTelegramApi(env, "editMessageText", {
          chat_id: chatId,
          message_id: messageId,
          text: buildTelegramMessageHtml(article, "❌ <b>REJECTED</b>"),
          parse_mode: "HTML",
          disable_web_page_preview: true,
          reply_markup: { inline_keyboard: [] },
        });
      }
    }
  }

  return jsonResponse({ ok: true });
}

/**
 * Route 5: GET /api/news
 * Supports multi-select `categories=Myanmar,Tech,Business`, `date=YYYY-MM-DD` (Myanmar Time),
 * `search`, `page`, and `limit`. Never exposes source_url, source_name, or title_en.
 */
async function handleGetNews(request, env) {
  const url = new URL(request.url);
  const rawCategories = (url.searchParams.get("categories") || url.searchParams.get("category") || "").trim();
  const dateParam = (url.searchParams.get("date") || "").trim();
  const search = (url.searchParams.get("search") || "").trim();

  const parsedPage = parseInt(url.searchParams.get("page") || "1", 10);
  const parsedLimit = parseInt(url.searchParams.get("limit") || "12", 10);

  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 50) : 12;
  const offset = (page - 1) * limit;

  const conditions = ["status = 'approved'"];
  const bindings = [];

  if (rawCategories && rawCategories !== "All") {
    const selected = rawCategories
      .split(",")
      .map((c) => c.trim())
      .filter((c) => VALID_CATEGORIES.has(c));

    if (selected.length > 0) {
      const placeholders = selected.map(() => "?").join(", ");
      conditions.push(`category IN (${placeholders})`);
      bindings.push(...selected);
    }
  }

  if (dateParam) {
    const range = myanmarDateToUtcRange(dateParam);
    if (range) {
      conditions.push("published_at >= ? AND published_at < ?");
      bindings.push(range.startIso, range.endIso);
    }
  }

  if (search) {
    const pattern = `%${search}%`;
    conditions.push("(title_mm LIKE ? OR summary_mm LIKE ? OR public_id LIKE ?)");
    bindings.push(pattern, pattern, pattern);
  }

  const whereClause = conditions.join(" AND ");

  const countRow = await env.DB.prepare(
    `SELECT COUNT(*) AS total FROM articles WHERE ${whereClause}`
  )
    .bind(...bindings)
    .first();

  const total = Number(countRow?.total || 0);
  const totalPages = total === 0 ? 1 : Math.ceil(total / limit);

  const listResult = await env.DB.prepare(
    `SELECT
       id, public_id, category,
       title_mm, summary_mm, content_mm,
       image_url, audio_url, published_at, created_at
     FROM articles
     WHERE ${whereClause}
     ORDER BY published_at DESC, id DESC
     LIMIT ? OFFSET ?`
  )
    .bind(...bindings, limit, offset)
    .all();

  return jsonResponse({
    articles: listResult.results || [],
    total,
    page,
    totalPages,
  });
}

/**
 * Route 6: GET /api/news/:id (accepts internal id or 7-digit public_id)
 * Also supports internal TTS fetch with url_hash when needed.
 */
async function handleGetSingleArticle(idStr, env) {
  const isSevenDigit = /^\d{7}$/.test(idStr);
  const query = isSevenDigit
    ? `SELECT id, public_id, url_hash, category, title_mm, summary_mm, content_mm, image_url, audio_url, published_at, created_at
       FROM articles WHERE (public_id = ? OR id = ?) AND status = 'approved' LIMIT 1`
    : `SELECT id, public_id, url_hash, category, title_mm, summary_mm, content_mm, image_url, audio_url, published_at, created_at
       FROM articles WHERE id = ? AND status = 'approved' LIMIT 1`;

  const stmt = isSevenDigit
    ? env.DB.prepare(query).bind(idStr, Number(idStr))
    : env.DB.prepare(query).bind(Number(idStr));

  const article = await stmt.first();
  if (!article) {
    return jsonResponse({ error: "Article not found" }, 404);
  }
  return jsonResponse(article);
}

/**
 * Route 7: Admin REST Deletion (Protected by X-API-Secret)
 * - DELETE /api/admin/article/:public_id
 * - DELETE /api/admin/articles?date=YYYY-MM-DD | ?before=YYYY-MM-DD | ?from=YYYY-MM-DD&to=YYYY-MM-DD
 */
async function handleAdminDeleteById(publicId, request, env) {
  if (!(await verifyApiSecret(request, env))) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }
  const res = await env.DB.prepare("DELETE FROM articles WHERE public_id = ?")
    .bind(publicId)
    .run();
  return jsonResponse({ success: true, deleted: Number(res.meta?.changes || 0), public_id: publicId });
}

async function handleAdminDeleteByDate(request, env) {
  if (!(await verifyApiSecret(request, env))) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }
  const url = new URL(request.url);
  const dateParam = url.searchParams.get("date");
  const beforeParam = url.searchParams.get("before");
  const fromParam = url.searchParams.get("from");
  const toParam = url.searchParams.get("to");

  if (dateParam) {
    const r = myanmarDateToUtcRange(dateParam);
    if (!r) return jsonResponse({ error: "Invalid date format (YYYY-MM-DD)" }, 400);
    const res = await env.DB.prepare(
      "DELETE FROM articles WHERE COALESCE(published_at, created_at) >= ? AND COALESCE(published_at, created_at) < ?"
    )
      .bind(r.startIso, r.endIso)
      .run();
    return jsonResponse({ success: true, deleted: Number(res.meta?.changes || 0) });
  }

  if (beforeParam) {
    const r = myanmarDateToUtcRange(beforeParam);
    if (!r) return jsonResponse({ error: "Invalid before format (YYYY-MM-DD)" }, 400);
    const res = await env.DB.prepare(
      "DELETE FROM articles WHERE COALESCE(published_at, created_at) < ?"
    )
      .bind(r.startIso)
      .run();
    return jsonResponse({ success: true, deleted: Number(res.meta?.changes || 0) });
  }

  if (fromParam && toParam) {
    const startR = myanmarDateToUtcRange(fromParam);
    const endR = myanmarDateToUtcRange(toParam);
    if (!startR || !endR) return jsonResponse({ error: "Invalid from/to format (YYYY-MM-DD)" }, 400);
    const res = await env.DB.prepare(
      "DELETE FROM articles WHERE COALESCE(published_at, created_at) >= ? AND COALESCE(published_at, created_at) < ?"
    )
      .bind(startR.startIso, endR.endIso)
      .run();
    return jsonResponse({ success: true, deleted: Number(res.meta?.changes || 0) });
  }

  return jsonResponse({ error: "Provide date, before, or from & to query params" }, 400);
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";

    try {
      if (request.method === "GET" && pathname === "/health") {
        return jsonResponse({ status: "ok", timestamp: new Date().toISOString() });
      }

      if (request.method === "POST" && pathname === "/api/check-url") {
        return await handleCheckUrl(request, env);
      }

      if (request.method === "POST" && pathname === "/api/draft") {
        return await handleCreateDraft(request, env);
      }

      const audioAttachMatch = pathname.match(/^\/api\/article\/(\d+)\/audio$/);
      if (request.method === "POST" && audioAttachMatch) {
        return await handleAttachAudio(Number(audioAttachMatch[1]), request, env);
      }

      if (request.method === "POST" && pathname === "/webhook/telegram") {
        return await handleTelegramWebhook(request, env, ctx);
      }

      if (request.method === "GET" && pathname === "/api/news") {
        return await handleGetNews(request, env);
      }

      const singleArticleMatch = pathname.match(/^\/api\/news\/(\d+)$/);
      if (request.method === "GET" && singleArticleMatch) {
        return await handleGetSingleArticle(singleArticleMatch[1], env);
      }

      const adminDelIdMatch = pathname.match(/^\/api\/admin\/article\/(\d{7})$/);
      if (request.method === "DELETE" && adminDelIdMatch) {
        return await handleAdminDeleteById(adminDelIdMatch[1], request, env);
      }

      if (request.method === "DELETE" && pathname === "/api/admin/articles") {
        return await handleAdminDeleteByDate(request, env);
      }

      return jsonResponse({ error: "Not Found" }, 404);
    } catch (err) {
      console.error("Unhandled Worker error:", err);
      return jsonResponse({ error: "Internal Server Error" }, 500);
    }
  },
};
