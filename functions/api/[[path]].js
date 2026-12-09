const WORKER_ORIGIN = "https://ai-news-portal-api.www-goodguys.workers.dev";

export async function onRequest(context) {
  const { request } = context;
  const reqUrl = new URL(request.url);
  const path = reqUrl.pathname;

  // Only allow public read/view API routes through the first-party proxy
  const isAllowedRoute =
    (request.method === "GET" && (path === "/api/news" || path === "/api/facts" || /^\/api\/news\/\d+$/.test(path) || /^\/api\/media\/\d{7}$/.test(path))) ||
    (request.method === "POST" && /^\/api\/news\/\d+\/view$/.test(path));

  if (!isAllowedRoute) {
    return new Response(JSON.stringify({ error: "Not Found" }), {
      status: 404,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }

  const targetUrl = `${WORKER_ORIGIN}${path}${reqUrl.search}`;
  const fwdHeaders = new Headers();
  fwdHeaders.set("Accept", request.headers.get("Accept") || "application/json");
  fwdHeaders.set("Origin", reqUrl.origin);
  const clientIp = request.headers.get("CF-Connecting-IP");
  if (clientIp) fwdHeaders.set("CF-Connecting-IP", clientIp);

  const upstream = await fetch(targetUrl, {
    method: request.method,
    headers: fwdHeaders,
  });

  const respHeaders = new Headers();
  respHeaders.set("Content-Type", upstream.headers.get("Content-Type") || "application/json; charset=utf-8");
  respHeaders.set("X-Content-Type-Options", "nosniff");
  respHeaders.set("Referrer-Policy", "strict-origin-when-cross-origin");
  respHeaders.set(
    "Cache-Control",
    request.method === "GET" ? "public, max-age=30, s-maxage=30" : "no-store"
  );

  return new Response(upstream.body, {
    status: upstream.status,
    headers: respHeaders,
  });
}
