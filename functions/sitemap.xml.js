const WORKER_ORIGIN = "https://ai-news-portal-api.www-goodguys.workers.dev";

export async function onRequestGet(context) {
  const reqUrl = new URL(context.request.url);
  const upstream = await fetch(
    `${WORKER_ORIGIN}/sitemap.xml?origin=${encodeURIComponent(reqUrl.origin)}`,
    { method: "GET" }
  );

  if (!upstream.ok) {
    return new Response("Sitemap unavailable", { status: 502 });
  }

  return new Response(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=300, s-maxage=300",
      "X-Robots-Tag": "index, follow",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
