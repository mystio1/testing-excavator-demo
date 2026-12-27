// Lets the operator's page open in a browser without a network. (The Android app does not need
// this: its pages are inside the app.) It keeps one copy of the /operator page and the files that
// page uses. The page holds no personal data; that comes from /api, which is never kept here.
const CACHE = "operator-page";
const PAGE = "/operator";
const filesOf = (html) => [...new Set(html.match(/\/_next\/static\/[^"'\\\s<>()]+/g) ?? [])];

// Every file first, the page last: a half-finished save never replaces a working copy.
async function save(response) {
  if (!response.ok || response.redirected) return;
  const cache = await caches.open(CACHE);
  const files = filesOf(await response.clone().text());
  await Promise.all(
    files.map(async (url) => {
      if (await cache.match(url, { ignoreVary: true })) return;
      const file = await fetch(url);
      if (!file.ok) throw new Error(`${url}: ${file.status}`);
      await cache.put(url, file);
    }),
  );
  await cache.put(PAGE, response);
  const keep = new Set([PAGE, ...files].map((url) => new URL(url, location.origin).href));
  for (const request of await cache.keys()) if (!keep.has(request.url)) await cache.delete(request);
}

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(fetch(PAGE).then(save));
});
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin) return;

  if (request.mode === "navigate" && url.pathname === PAGE) {
    // The newest page when there is a network, the saved one when there is none (or it is too slow).
    const live = fetch(request);
    event.waitUntil(live.then((response) => save(response.clone())).catch(() => {}));
    const saved = () => caches.match(PAGE, { ignoreVary: true, ignoreSearch: true });
    event.respondWith(
      Promise.race([live, new Promise((_, reject) => setTimeout(reject, 8000))])
        .catch(async () => (await saved()) ?? live),
    );
  } else if (url.pathname.startsWith("/_next/static/")) {
    // Their names change with every release, so a saved one is never out of date.
    event.respondWith(caches.match(request, { ignoreVary: true }).then((saved) => saved ?? fetch(request)));
  }
});
