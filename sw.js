// ============================================================
// 极简 service worker
// 两个作用：
//   1) 让 Chrome / Edge 满足「可安装 PWA」的条件（要求页面注册了带 fetch 处理的 SW）；
//      只有 manifest 没有 SW 时，浏览器不会给「安装」入口，加不到桌面。
//   2) 断网时还能打开看过的页面。
// 策略：网络优先（永远先取线上最新文件，取了再顺手缓存），只有断网才回落到缓存。
// 不做「缓存优先」：宁可慢一点，也不能让人改了代码还看到旧版 —— 那才是 PWA 的老坑。
// ============================================================
var CACHE = 'sf-shell-v1';

self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil(self.clients.claim().then(function () {
    return caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) {
        return caches.delete(k);
      }));
    });
  }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;

  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  // 只缓存本站静态资源；云端 RPC（数据库）走的是另一个域名，绝不能缓存
  if (url.origin !== self.location.origin) return;

  e.respondWith(
    fetch(req).then(function (res) {
      if (res && res.ok && res.type === 'basic') {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); });
      }
      return res;
    }).catch(function () {
      return caches.match(req).then(function (hit) {
        return hit || caches.match('./index.html');
      });
    })
  );
});
