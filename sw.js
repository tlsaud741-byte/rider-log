const V = 'golmok-v106';
// 앱 버전: 23
// 화면 해시: 55a90f01abe5
const FILES = ['./', 'index.html', 'app.js', 'hazard.js', 'shot.js', 'rules.js', 'h3.js', 'orb.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'PretendardVariable.woff2'];
const CDN = ['https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css', 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js', 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js'];
async function putOk(cache, req, res) {
  if (!res || !res.ok) return;
  try { await cache.put(req, res.clone()); } catch (err) { }
}
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(FILES).then(() => c.addAll(CDN).catch(() => { })))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.hostname === 'cdnjs.cloudflare.com') {
    // 설치 때 넣어 둔 CORS 복사본은 그대로 쓴다. 다시 받을 때는 cors로 요청해 ok만 저장한다.
    // no-cors의 opaque는 성공과 실패가 안 갈리므로 저장하지 않는다.
    e.respondWith((async () => {
      const cache = await caches.open(V);
      const hit = await cache.match(e.request);
      if (hit && hit.ok) return hit;
      const req = new Request(e.request.url, { mode: 'cors', credentials: 'omit' });
      const res = await fetch(req);
      await putOk(cache, req, res);
      return res;
    })());
    return;
  }
  // 이미 본 OpenStreetMap 타일만 저장. 세계 전체를 미리 받지 않음.
  // ok가 아닌 응답은 저장하지 않는다. 저장이 실패해도 받아 둔 이미지는 그대로 보여 준다.
  if (u.hostname === 'tile.openstreetmap.org' || u.hostname === 'api.vworld.kr') {
    e.respondWith((async () => {
      const cache = await caches.open(V);
      const hit = await cache.match(e.request);
      if (hit && hit.ok) return hit;
      let last = null;
      for (let i = 0; i < 2; i++) {
        try {
          const res = await fetch(e.request);
          if (res && res.ok) {
            await putOk(cache, e.request, res);
            return res;
          }
          if (res) last = res;
        } catch (err) { }
      }
      if (last) return last;
      return Response.error();
    })());
    return;
  }
  if (u.origin !== location.origin) return;
  // 새 버전이 있으면 받고, 인터넷이 없으면 성공했던 저장본만 사용
  e.respondWith((async () => {
    const cache = await caches.open(V);
    try {
      const res = await fetch(e.request);
      await putOk(cache, e.request, res);
      return res;
    } catch (err) {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      if (hit && hit.ok) return hit;
      throw err;
    }
  })());
});
