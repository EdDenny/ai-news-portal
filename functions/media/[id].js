const WORKER_ORIGIN = "https://ai-news-portal-api.www-goodguys.workers.dev";

export async function onRequestGet(context) {
  const id = String(context.params?.id || "").trim();
  if (!/^\d{7}$/.test(id)) {
    return new Response(null, { status: 404 });
  }

  const upstream = await fetch(`${WORKER_ORIGIN}/api/media/${id}`, {
    method: "GET",
    cf: { cacheTtl: 86400, cacheEverything: true },
  });

  if (!upstream.ok) {
    return new Response(null, { status: 404 });
  }

  const headers = new Headers();
  headers.set("Content-Type", upstream.headers.get("Content-Type") || "image/jpeg");
  headers.set("Cache-Control", "public, max-age=86400, s-maxage=86400");
  headers.set("X-Content-Type-Options", "nosniff");

  return new Response(upstream.body, { status: 200, headers });
}
