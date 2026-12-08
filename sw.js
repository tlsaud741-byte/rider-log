const V = 'golmok-v9';
// 품질 게이트 PR을 합칠 때는 아래 목록에 'logic.js'만 넣으면 됩니다. 타일 처리와 캐시 이름은 이 파일을 유지하세요.
const FILES = ['./', 'index.html', 'app.js', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png'];
const CDN = ['https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css', 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js', 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(FILES).then(() => c.addAll(CDN).catch(() => { })))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.hostname === 'cdnjs.cloudflare.com') { e.respondWith(caches.match(e.request).then(r => r || fetch(e.request).then(x => { const c = x.clone(); caches.open(V).then(k => k.put(e.request, c)); return x; }))); return; }
  // 이미 본 OpenStreetMap 타일만 저장. 세계 전체를 미리 받지 않음.
  // 200이 아닌 응답과 opaque 응답은 저장하지 않고, 실패하면 네트워크를 한 번 더 시도한다.
  if (u.hostname === 'tile.openstreetmap.org') {
    e.respondWith((async () => {
      const cache = await caches.open(V);
      const hit = await cache.match(e.request);
      if (hit) return hit;
      const ok = (res) => res && res.type !== 'opaque' && res.status === 200;
      let last = null;
      for (let i = 0; i < 2; i++) {
        try {
          const res = await fetch(e.request);
          if (ok(res)) {
            await cache.put(e.request, res.clone());
            return res;
          }
          last = res;
        } catch (err) {
          last = null;
        }
      }
      if (last) return last;
      return Response.error();
    })());
    return;
  }
  if (u.origin !== location.origin) return;
  // 새 버전이 있으면 받고, 인터넷이 없으면 저장본 사용
  e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(V).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
