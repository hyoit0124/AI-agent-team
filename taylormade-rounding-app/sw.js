// 앱 화면과 장표 이미지를 캐시해 매장 와이파이가 약해도 빠르게 열리도록 합니다.
// 푸시 알림(Firebase Cloud Messaging)도 여기서 받습니다.
const CACHE = 'rounding-v20';
const CORE = ['./', 'index.html', 'manifest.webmanifest', 'icons/icon-192.png'];
try {
  importScripts('https://www.gstatic.com/firebasejs/11.10.0/firebase-app-compat.js', 'https://www.gstatic.com/firebasejs/11.10.0/firebase-messaging-compat.js');
  firebase.initializeApp({
    apiKey: "AIzaSyDODwIKfHJvbnJHH3hkl51hjrYSCtaJz4U",
    authDomain: "taylormade-store.firebaseapp.com",
    projectId: "taylormade-store",
    storageBucket: "taylormade-store.firebasestorage.app",
    messagingSenderId: "862375468949",
    appId: "1:862375468949:web:76676fa9eeba55c9caa09c"
  });
  firebase.messaging();   // 앱이 닫혀 있을 때 알림을 표시
} catch (e) { /* 오프라인이면 알림 기능만 건너뜀 */ }
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const d = e.notification.data || {};
  const link = (d.FCM_MSG && d.FCM_MSG.notification && d.FCM_MSG.notification.click_action) || './';
  e.waitUntil(clients.matchAll({type: 'window', includeUncontrolled: true}).then(ws => {
    for (const w of ws) { if (w.url.includes('taylormade-rounding-app') && 'focus' in w) return w.focus(); }
    return clients.openWindow(link);
  }));
});
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});
