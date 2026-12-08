// 매장 관리 어플 · 푸시 알림 서버 기능 (Firebase Cloud Functions)
// 채팅·라운딩·보완 요청이 생기면 해당 매장 또는 관리자 휴대폰으로 알림을 보냅니다.
const {onDocumentCreated, onDocumentUpdated} = require('firebase-functions/v2/firestore');
const {onSchedule} = require('firebase-functions/v2/scheduler');
const {setGlobalOptions} = require('firebase-functions/v2');
const {initializeApp} = require('firebase-admin/app');
const {getFirestore} = require('firebase-admin/firestore');
const {getMessaging} = require('firebase-admin/messaging');

initializeApp();
setGlobalOptions({region: 'asia-northeast3', maxInstances: 5});
const db = getFirestore();
const APP = 'https://hyoit0124.github.io/AI-agent-team/taylormade-rounding-app/';

async function tokensFor(target){
  const q = target.store
    ? db.collection('tokens').where('store', '==', target.store)
    : db.collection('tokens').where('role', '==', 'admin');
  const s = await q.get();
  return s.docs.map(d => d.id);
}
async function send(target, title, body, tab){
  const tokens = await tokensFor(target);
  if(!tokens.length) return 0;
  const res = await getMessaging().sendEachForMulticast({
    tokens,
    notification: {title, body: (body || '').slice(0, 120)},
    data: {tab: tab || ''},
    webpush: {
      notification: {icon: APP + 'icons/icon-192.png', badge: APP + 'icons/icon-192.png'},
      fcmOptions: {link: APP + (tab ? '#' + tab : '')}
    }
  });
  // 더 이상 쓰지 않는 기기 정리
  const bad = [];
  res.responses.forEach((r, i) => {
    const code = (r.error && r.error.code) || '';
    if(!r.success && /registration-token-not-registered|invalid-registration-token|invalid-argument/.test(code)) bad.push(tokens[i]);
  });
  await Promise.all(bad.map(t => db.collection('tokens').doc(t).delete().catch(() => {})));
  return res.successCount;
}
const dLabel = d => { if(!d) return ''; const x = new Date(d + 'T00:00:00+09:00'); return `${x.getMonth()+1}/${x.getDate()}(${'일월화수목금토'[x.getDay()]})`; };

// 채팅: 매장 → 관리자, 관리자 → 매장
exports.notifyChat = onDocumentCreated('chat/{id}', async e => {
  const m = e.data && e.data.data(); if(!m) return;
  if(m.from === 'store') await send({role: 'admin'}, `💬 ${m.store}`, m.text, 'talk');
  else await send({store: m.store}, '💬 본사 VMD', m.text, 'talk');
});

// 라운딩: 매장 신청 → 관리자, 본사 일정 등록 → 매장
exports.notifyVisitNew = onDocumentCreated('visits/{id}', async e => {
  const v = e.data && e.data.data(); if(!v) return;
  if(v.kind === 'request') await send({role: 'admin'}, `📅 라운딩 신청 · ${v.store}`, `${dLabel(v.date)} ${v.slot || ''} ${v.note || ''}`, 'talk');
  else await send({store: v.store}, '📅 본사 라운딩 일정', `${dLabel(v.date)} ${v.slot || ''} 방문 예정 ${v.note ? '· ' + v.note : ''}`, 'talk');
});

// 라운딩 상태 변경: 확정·어려움 → 매장, 매장 취소 → 관리자
exports.notifyVisitUpdate = onDocumentUpdated('visits/{id}', async e => {
  const b = e.data.before.data(), a = e.data.after.data();
  if(!a || b.status === a.status) return;
  if(a.status === '확정') await send({store: a.store}, '📅 라운딩 확정', `${dLabel(a.date)} ${a.slot || ''} 본사 라운딩이 확정됐어요${a.reply ? ' · ' + a.reply : ''}`, 'talk');
  else if(a.status === '반려') await send({store: a.store}, '📅 라운딩 일정 안내', a.reply || '신청하신 날짜는 어려워요. 다른 날짜로 다시 신청해 주세요.', 'talk');
  else if(a.status === '취소' && a.kind === 'request') await send({role: 'admin'}, `📅 라운딩 취소 · ${a.store}`, `${dLabel(a.date)} 신청을 취소했어요`, 'talk');
  else if(a.status === '취소' && a.kind === 'plan') await send({store: a.store}, '📅 라운딩 일정 취소', `${dLabel(a.date)} 본사 방문이 취소됐어요`, 'talk');
});

// 검수 결과: 보완 요청 · 승인 → 매장
exports.notifyReview = onDocumentUpdated('subs/{id}', async e => {
  const b = e.data.before.data(), a = e.data.after.data();
  if(!a || b.status === a.status) return;
  if(a.status === 'fix') await send({store: a.store}, '🔧 보완 요청', a.reason || '관리자가 보완을 요청했어요. 앱에서 확인해 주세요.', 'upload');
  else if(a.status === 'ok' && a.auto !== 'self') await send({store: a.store}, '✅ 승인 완료', a.okNote || '이번 주 VM이 승인됐어요. 스탬프를 드려요.', 'mine');
});

// 매주 목요일 오전 10시: 아직 안 올린 매장에 마감 알림
exports.remindUpload = onSchedule({schedule: '0 10 * * 4', timeZone: 'Asia/Seoul'}, async () => {
  const cfg = await db.collection('config').doc('current').get();
  if(!cfg.exists) return;
  const {week, label, due} = cfg.data();
  const stores = (await db.collection('codes').get()).docs.map(d => d.id);
  let n = 0;
  for(const store of stores){
    const s = await db.collection('subs').doc(`${week}__${store}`).get();
    if(s.exists && s.data().status !== 'none' && s.data().status !== 'fix') continue;
    n += await send({store}, '📸 VM 사진 마감 안내', `${label || '이번 주'} 사진을 ${due || '금요일'}까지 올려 주세요.`, 'upload');
  }
  console.log('reminders sent', n);
});

// ---- 관리자 이름 로그인 ----
// 앱에서 익명 접속 → 이름·공통 비밀번호를 보내면 여기서 확인하고 그 접속에 관리자 권한(admin)을 붙입니다.
// 이름 목록과 비밀번호(해시)는 config/adminAuth 에 있고, 대표 이메일 계정만 앱의 '관리자 로그인 설정'에서 바꿀 수 있습니다.
const {onCall, HttpsError} = require('firebase-functions/v2/https');
const {getAuth} = require('firebase-admin/auth');
const {FieldPath, FieldValue} = require('firebase-admin/firestore');
const crypto = require('crypto');
const normName = s => String(s || '').replace(/\s+/g, '');

exports.adminLogin = onCall({region: 'asia-northeast3'}, async (req) => {
  if(!req.auth) throw new HttpsError('unauthenticated', '먼저 접속이 필요해요. 새로고침 후 다시 해 주세요.');
  const name = normName(req.data && req.data.name);
  const pw = String((req.data && req.data.pw) || '');
  if(!name || !pw || name.length > 20 || pw.length > 100) throw new HttpsError('invalid-argument', '이름과 관리자 비밀번호를 입력해 주세요.');
  const ref = db.doc('config/adminAuth');
  const snap = await ref.get();
  const a = snap.exists ? snap.data() : null;
  if(!a || !a.hash || !a.salt) throw new HttpsError('failed-precondition', '관리자 로그인 설정이 아직 없어요. 대표 이메일로 로그인해 먼저 설정해 주세요.');
  const known = (a.names || []).map(normName).includes(name);
  const key = known ? name : '_unknown';
  const now = Date.now();
  const f = (a.fails || {})[key] || {n: 0, until: 0};
  if(f.until > now) throw new HttpsError('resource-exhausted', `시도가 많아 잠시 막혔어요. ${Math.ceil((f.until - now) / 60000)}분 뒤에 다시 해 주세요.`);
  const want = Buffer.from(a.hash, 'base64');
  const got = crypto.pbkdf2Sync(pw, Buffer.from(a.salt, 'base64'), a.iter || 120000, want.length || 32, 'sha256');
  const ok = known && got.length === want.length && crypto.timingSafeEqual(got, want);
  if(!ok){
    const n = (f.n || 0) + 1;
    await ref.update(new FieldPath('fails', key), n >= 5 ? {n: 0, until: now + 10 * 60 * 1000} : {n, until: 0});
    throw new HttpsError('permission-denied', '이름 또는 비밀번호가 맞지 않아요.');
  }
  if(f.n || f.until) await ref.update(new FieldPath('fails', key), FieldValue.delete());
  await getAuth().setCustomUserClaims(req.auth.uid, {admin: true, name});
  return {name};
});
