/**
 * Cloudflare Worker Backend & Telegram Approval Bot
 * Supports instant publish on Telegram approval + async Render TTS audio callback.
 */

const VALID_CATEGORIES = new Set(["Myanmar", "Tech", "World"]);

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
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

function buildTelegramMessageHtml(article, statusFooter = "") {
  const categoryTag = `#${escapeHtml(article.category)}`;
  const sourceName = escapeHtml(article.source_name);
  const titleMm = escapeHtml(article.title_mm);
  const summaryMm = escapeHtml(article.summary_mm);

  const links = [];
  if (article.audio_url) {
    links.push(`<a href="${escapeHtml(article.audio_url)}">🔊 Listen Audio (MP3)</a>`);
  }
  if (article.source_url) {
    links.push(`<a href="${escapeHtml(article.source_url)}">🔗 Original Article</a>`);
  }

  let message = `${categoryTag} | <i>${sourceName}</i>\n\n`;
  message += `<b>${titleMm}</b>\n\n`;
  message += `${summaryMm}`;

  if (links.length > 0) {
    message += `\n\n${links.join("  •  ")}`;
  }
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

/**
 * Trigger Render server asynchronously to synthesize & upload MP3 after approval.
 */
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

  const category = body.category.trim();
  if (!VALID_CATEGORIES.has(category)) {
    return jsonResponse(
      { error: "Invalid category. Must be one of: Myanmar, Tech, World" },
      400
    );
  }

  const createdAt = new Date().toISOString();
  const imageUrl = typeof body.image_url === "string" && body.image_url.trim() ? body.image_url.trim() : null;
  const audioUrl = typeof body.audio_url === "string" && body.audio_url.trim() ? body.audio_url.trim() : null;

  let insertResult;
  try {
    insertResult = await env.DB.prepare(
      `INSERT INTO articles (
        url_hash, source_url, source_name, category,
        title_en, title_mm, summary_mm, content_mm,
        image_url, audio_url, status, created_at, published_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, NULL)`
    )
      .bind(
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
    category,
    source_name: body.source_name.trim(),
    title_mm: body.title_mm.trim(),
    summary_mm: body.summary_mm.trim(),
    audio_url: audioUrl,
    source_url: body.source_url.trim(),
  };

  if (env.TELEGRAM_BOT_TOKEN && env.ADMIN_CHAT_ID) {
    await callTelegramApi(env, "sendMessage", {
      chat_id: env.ADMIN_CHAT_ID,
      text: buildTelegramMessageHtml(articleForTelegram),
      parse_mode: "HTML",
      disable_web_page_preview: false,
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

  return jsonResponse({ success: true, id: insertedId }, 201);
}

/**
 * Route 3: POST /api/article/:id/audio (Requires X-API-Secret)
 * Attaches generated MP3 URL to an approved article once TTS finishes.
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
    "SELECT id, category, source_name, title_mm, summary_mm, audio_url, source_url, status FROM articles WHERE id = ? LIMIT 1"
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

    // Trigger Render async TTS generation in background if audio isn't attached yet
    if (!article.audio_url && ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(triggerRenderAudioGeneration(env, articleId));
    }

    await callTelegramApi(env, "answerCallbackQuery", {
      callback_query_id: callbackQuery.id,
      text: "Published live! Generating audio...",
    });

    const footer = article.audio_url
      ? "✅ <b>APPROVED &amp; PUBLISHED LIVE</b>"
      : "✅ <b>APPROVED &amp; PUBLISHED LIVE</b>\n🔊 <i>Generating Burmese audio in background...</i>";

    if (chatId && messageId) {
      await callTelegramApi(env, "editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text: buildTelegramMessageHtml(article, footer),
        parse_mode: "HTML",
        disable_web_page_preview: false,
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
 */
async function handleGetNews(request, env) {
  const url = new URL(request.url);
  const rawCategory = (url.searchParams.get("category") || "All").trim();
  const search = (url.searchParams.get("search") || "").trim();

  const parsedPage = parseInt(url.searchParams.get("page") || "1", 10);
  const parsedLimit = parseInt(url.searchParams.get("limit") || "12", 10);

  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 50) : 12;
  const offset = (page - 1) * limit;

  const conditions = ["status = 'approved'"];
  const bindings = [];

  if (rawCategory && rawCategory !== "All" && VALID_CATEGORIES.has(rawCategory)) {
    conditions.push("category = ?");
    bindings.push(rawCategory);
  }

  if (search) {
    const pattern = `%${search}%`;
    conditions.push("(title_mm LIKE ? OR summary_mm LIKE ?)");
    bindings.push(pattern, pattern);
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
       id, source_url, source_name, category,
       title_en, title_mm, summary_mm, content_mm,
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
 * Route 6: GET /api/news/:id
 */
async function handleGetSingleArticle(articleId, env) {
  const article = await env.DB.prepare(
    `SELECT
       id, url_hash, source_url, source_name, category,
       title_en, title_mm, summary_mm, content_mm,
       image_url, audio_url, status, published_at, created_at
     FROM articles
     WHERE id = ? AND status = 'approved'
     LIMIT 1`
  )
    .bind(articleId)
    .first();

  if (!article) {
    return jsonResponse({ error: "Article not found" }, 404);
  }

  return jsonResponse(article);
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
        return await handleGetSingleArticle(Number(singleArticleMatch[1]), env);
      }

      return jsonResponse({ error: "Not Found" }, 404);
    } catch (err) {
      console.error("Unhandled Worker error:", err);
      return jsonResponse({ error: "Internal Server Error" }, 500);
    }
  },
};
