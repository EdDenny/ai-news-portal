const WORKER_ORIGIN = "https://ai-news-portal-api.www-goodguys.workers.dev";
const SITE_NAME = "Update News Myanmar";

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeJsonLd(obj) {
  return JSON.stringify(obj).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  const path = url.pathname;

  // Skip non-HTML paths
  if (
    request.method !== "GET" ||
    path.startsWith("/api/") ||
    path.startsWith("/media/") ||
    path === "/sitemap.xml" ||
    path === "/robots.txt" ||
    /\.(css|js|png|jpg|jpeg|webp|svg|ico|woff2?|json|xml|txt)$/i.test(path)
  ) {
    return next();
  }

  const articlePathMatch = path.match(/^\/article\/(\d{7})\/?$/);
  const articleId = articlePathMatch ? articlePathMatch[1] : (url.searchParams.get("article") || "").trim();

  // For clean /article/:id URLs, serve index.html with 200 OK
  let baseResponse;
  if (articlePathMatch) {
    baseResponse = await env.ASSETS.fetch(new URL("/", request.url));
  } else {
    baseResponse = await next();
  }

  const contentType = baseResponse.headers.get("content-type") || "";
  if (!contentType.includes("text/html")) {
    return baseResponse;
  }

  // Home or Category page: ensure absolute canonical & og:url
  if (!articleId || !/^\d+$/.test(articleId)) {
    const category = (url.searchParams.get("category") || "").trim();
    const canonicalUrl = category
      ? `${url.origin}/?category=${encodeURIComponent(category)}`
      : `${url.origin}/`;

    const siteLd = {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "NewsMediaOrganization",
          name: SITE_NAME,
          url: `${url.origin}/`,
          description: "နေ့စဉ် မြန်မာနှင့် နိုင်ငံတကာ နောက်ဆုံးရသတင်းများ",
          inLanguage: "my",
        },
        {
          "@type": "WebSite",
          name: SITE_NAME,
          url: `${url.origin}/`,
          inLanguage: "my",
          potentialAction: {
            "@type": "SearchAction",
            target: `${url.origin}/?search={search_term_string}`,
            "query-input": "required name=search_term_string",
          },
        },
      ],
    };

    return new HTMLRewriter()
      .on("link#canonical-link", {
        element(el) {
          el.setAttribute("href", canonicalUrl);
        },
      })
      .on("meta#og-url", {
        element(el) {
          el.setAttribute("content", canonicalUrl);
        },
      })
      .on("script#org-jsonld", {
        element(el) {
          el.setInnerContent(escapeJsonLd(siteLd), { html: true });
        },
      })
      .transform(baseResponse);
  }

  // Article page: fetch article metadata server-side for full SEO / OG / JSON-LD
  let article = null;
  try {
    const res = await fetch(`${WORKER_ORIGIN}/api/news/${encodeURIComponent(articleId)}`, {
      headers: { Accept: "application/json", Origin: url.origin },
    });
    if (res.ok) {
      article = await res.json();
    }
  } catch {
    article = null;
  }

  if (!article || !article.title_mm) {
    return baseResponse;
  }

  const pubId = article.public_id || articleId;
  const canonicalUrl = `${url.origin}/article/${pubId}`;
  const pageTitle = `${article.title_mm} | ${SITE_NAME}`;
  const description = (article.summary_mm || article.title_mm || "").slice(0, 160);
  const imageUrl = article.has_image ? `${url.origin}/media/${pubId}` : "";
  const publishedIso = article.published_at || article.created_at || new Date().toISOString();
  const category = article.category || "World";

  const articleJsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "NewsArticle",
        headline: article.title_mm,
        description,
        articleBody: article.content_mm || article.summary_mm || "",
        articleSection: category,
        inLanguage: "my",
        datePublished: publishedIso,
        dateModified: publishedIso,
        mainEntityOfPage: { "@type": "WebPage", "@id": canonicalUrl },
        author: { "@type": "Organization", name: SITE_NAME, url: `${url.origin}/` },
        publisher: { "@type": "Organization", name: SITE_NAME, url: `${url.origin}/` },
        ...(imageUrl ? { image: [imageUrl] } : {}),
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: `${url.origin}/` },
          {
            "@type": "ListItem",
            position: 2,
            name: category,
            item: `${url.origin}/?category=${encodeURIComponent(category)}`,
          },
          { "@type": "ListItem", position: 3, name: article.title_mm, item: canonicalUrl },
        ],
      },
    ],
  };

  const noscriptHtml = `<noscript><article style="max-width:720px;margin:24px auto;padding:16px;font-family:sans-serif;line-height:1.8"><h1>${escapeHtml(
    article.title_mm
  )}</h1>${
    imageUrl
      ? `<img src="${escapeHtml(imageUrl)}" alt="${escapeHtml(article.title_mm)}" style="max-width:100%;height:auto;border-radius:12px" />`
      : ""
  }<p><strong>${escapeHtml(article.summary_mm || "")}</strong></p><div>${escapeHtml(
    article.content_mm || ""
  )
    .split(/\n+/)
    .map((p) => `<p>${p}</p>`)
    .join("")}</div>${
    Array.isArray(article.related) && article.related.length
      ? `<nav aria-label="Related"><h2>ဆက်စပ်သတင်းများ</h2><ul>${article.related
          .filter((r) => r && r.public_id && r.title_mm)
          .map((r) => `<li><a href="${escapeHtml(`${url.origin}/article/${r.public_id}`)}">${escapeHtml(r.title_mm)}</a></li>`)
          .join("")}</ul></nav>`
      : ""
  }</article></noscript>`;

  return new HTMLRewriter()
    .on("title", {
      element(el) {
        el.setInnerContent(pageTitle);
      },
    })
    .on('meta[name="description"]', {
      element(el) {
        el.setAttribute("content", description);
      },
    })
    .on("link#canonical-link", {
      element(el) {
        el.setAttribute("href", canonicalUrl);
      },
    })
    .on('meta[property="og:type"]', {
      element(el) {
        el.setAttribute("content", "article");
      },
    })
    .on("meta#og-url", {
      element(el) {
        el.setAttribute("content", canonicalUrl);
      },
    })
    .on("meta#og-title", {
      element(el) {
        el.setAttribute("content", pageTitle);
      },
    })
    .on("meta#og-description", {
      element(el) {
        el.setAttribute("content", description);
      },
    })
    .on("meta#og-image", {
      element(el) {
        if (imageUrl) el.setAttribute("content", imageUrl);
      },
    })
    .on("meta#tw-title", {
      element(el) {
        el.setAttribute("content", pageTitle);
      },
    })
    .on("meta#tw-description", {
      element(el) {
        el.setAttribute("content", description);
      },
    })
    .on("meta#tw-image", {
      element(el) {
        if (imageUrl) el.setAttribute("content", imageUrl);
      },
    })
    .on("head", {
      element(el) {
        el.append(
          `<meta property="article:published_time" content="${escapeHtml(publishedIso)}" />` +
            `<meta property="article:section" content="${escapeHtml(category)}" />`,
          { html: true }
        );
      },
    })
    .on("script#article-jsonld", {
      element(el) {
        el.setInnerContent(escapeJsonLd(articleJsonLd), { html: true });
      },
    })
    .on("main", {
      element(el) {
        el.prepend(noscriptHtml, { html: true });
      },
    })
    .transform(baseResponse);
}
