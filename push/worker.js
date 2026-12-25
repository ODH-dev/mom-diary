/**
 * 엄마의 일기장 — 폰 알림 보내는 곳 (Cloudflare Worker: mom-diary-push)
 *
 * 하는 일: "새 일기가 왔어요" 같은 짧은 알림만 보냄. 일기 내용·사진·목소리는 여기로 오지 않음.
 * 누구인지는 일기장 서버(Apps Script)의 login에 출입증('t.…')을 물어서 확인함. 비밀번호는 받지 않음.
 * 이곳이 멈춰도 일기장 자체는 그대로 쓸 수 있음 (알림 대신 '카톡으로 알리기'가 뜸).
 *
 * KV(STORE): vapid = 알림 서명 열쇠(처음 한 번 스스로 만듦), sub:<이름>:<해시> = 알림 받을 폰, last = 마지막 새 일기 날짜
 * cron: 매일 저녁 8시 30분(한국) — 저녁 알림을 켠 엄마 폰에, 그날 일기가 아직 없을 때만
 */
const SITE = 'https://odh-dev.github.io';
const PAGE = SITE + '/mom-diary/';
const API = 'https://script.google.com/macros/s/AKfycbwBN4vqze8nUU_T6rZX3fFUSTNwmNDfPSskkxuZPFpuGvWBOLtKqnDSv_jU2YW7ZN2YMw/exec';
const MOM = '엄마', SONS = ['동탁', '동학'];
const REACT = { '❤️': '엄마 일기가 고맙대요', '😂': '엄마 일기 보고 웃었대요', '👍': '엄마 일기가 좋았대요', '🥲': '엄마 일기에 마음이 짠했대요' };

const te = new TextEncoder();
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const concat = (...a) => { const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { out.set(x, i); i += x.length; } return out; };
const today = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

/* ---------- 알림 서명 열쇠 (VAPID) ---------- */
async function vapid(env) {
  const saved = await env.STORE.get('vapid', 'json');
  if (saved) return saved;
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const v = { jwk: await crypto.subtle.exportKey('jwk', kp.privateKey), pub: b64u(await crypto.subtle.exportKey('raw', kp.publicKey)) };
  await env.STORE.put('vapid', JSON.stringify(v));
  return v;
}
async function vapidHeader(v, endpoint) {
  const key = await crypto.subtle.importKey('jwk', v.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const part = o => b64u(te.encode(JSON.stringify(o)));
  const body = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: PAGE });
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(body));
  return 'vapid t=' + body + '.' + b64u(sig) + ', k=' + v.pub;
}

/* ---------- 내용 암호화 (RFC 8291, aes128gcm) ---------- */
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}
export async function encrypt(keys, text) {
  const ua = unb64u(keys.p256dh), auth = unb64u(keys.auth);
  const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const as = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', ua, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, kp.privateKey, 256));
  const ikm = await hkdf(auth, shared, concat(te.encode('WebPush: info\0'), ua, as), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(te.encode(text), Uint8Array.of(2))));
  return concat(salt, Uint8Array.of(0, 0, 16, 0), Uint8Array.of(65), as, ct);
}

/* ---------- 보내기 ---------- */
async function sendTo(env, name, sub, msg) {
  const v = await vapid(env);
  try {
    const r = await fetch(sub.endpoint, {
      method: 'POST',
      headers: { Authorization: await vapidHeader(v, sub.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high' },
      body: await encrypt(sub.keys, JSON.stringify(msg)),
    });
    if (r.status === 404 || r.status === 410) await env.STORE.delete(name);   // 앱을 지웠거나 알림을 끈 폰
    return r.ok;
  } catch (e) { return false; }
}
async function subsOf(env, who) {
  const l = await env.STORE.list({ prefix: 'sub:' + who + ':' });
  const all = await Promise.all(l.keys.map(async k => ({ name: k.name, sub: await env.STORE.get(k.name, 'json') })));
  return all.filter(x => x.sub);
}
async function push(env, who, msg) {
  const list = await subsOf(env, who);
  const ok = await Promise.all(list.map(x => sendTo(env, x.name, x.sub, msg)));
  return ok.some(Boolean);
}

/** 알림 문장은 여기서 정함. 일기나 답장 내용은 넣지 않음 (잠금 화면에 보일 수 있어서) */
export function compose(who, b) {
  const id = /^[0-9a-f]{8}$/.test(String(b.id || '')) ? String(b.id) : '';
  const url = PAGE + (id ? '#e-' + id : '');
  if (who === MOM) {
    if (b.kind === 'entry') return { to: SONS, msg: { title: '엄마가 새 일기를 남겼어요 💌', body: b.voice ? '엄마 목소리가 담겨 있어요. 들어 보세요.' : '열어 보고 한마디 남겨 주세요.', tag: 'entry-' + id, url } };
    if (b.kind === 'answer') return { to: SONS, msg: { title: '엄마가 질문에 답했어요 💬', body: b.voice ? '엄마 목소리로 답해 주셨어요.' : '일기로 답해 주셨어요.', tag: 'entry-' + id, url } };
    if (b.kind === 'reply') return { to: SONS, msg: { title: '엄마가 답장했어요 💌', body: b.voice ? '엄마 목소리 답장이에요.' : '눌러서 읽어 보세요.', tag: 'reply-' + id, url } };
    return null;
  }
  if (SONS.indexOf(who) < 0) return null;
  if (b.kind === 'reply') return { to: [MOM], msg: { title: who + '이가 답장했어요 💌', body: b.voice ? who + '이 목소리가 왔어요. 눌러서 들어 보세요.' : '눌러서 읽어 보세요.', tag: 'reply-' + who + id, url } };
  if (b.kind === 'react' && REACT[b.emoji]) return { to: [MOM], msg: { title: who + '이가 ' + b.emoji + ' 를 보냈어요', body: REACT[b.emoji], tag: 'react-' + who + id, url } };
  if (b.kind === 'ask') return { to: [MOM], msg: { title: who + '이가 물어봤어요 💬', body: '눌러서 보고, 말로 답해 주세요.', tag: 'ask', url: PAGE } };
  return null;
}

/* ---------- 누구인지 확인 ---------- */
const known = new Map();   // 출입증 → {who, 언제} (10분)
async function whoIs(key) {
  key = String(key || '');
  if (!/^t\.[\w-]{40,60}$/.test(key)) return '';
  const c = known.get(key);
  if (c && Date.now() - c.at < 600e3) return c.who;
  const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ fn: 'login', args: [key], key }) });
  const j = await r.json();
  const who = j.ok && j.result && j.result.ok ? j.result.who : '';
  if (who) known.set(key, { who, at: Date.now() });
  return who;
}
async function subName(who, endpoint) {
  const h = await crypto.subtle.digest('SHA-256', te.encode(endpoint));
  return 'sub:' + who + ':' + b64u(h).slice(0, 22);
}
function goodSub(s) {
  try { const u = new URL(s.endpoint); return u.protocol === 'https:' && /[a-z]$/i.test(u.hostname) && s.endpoint.length < 1200 && unb64u(s.keys.p256dh).length === 65 && unb64u(s.keys.auth).length === 16; } catch (e) { return false; }
}

export default {
  async fetch(req, env) {
    const cors = { 'Access-Control-Allow-Origin': SITE, 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin' };
    const json = (o, status) => new Response(JSON.stringify(o), { status: status || 200, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const path = new URL(req.url).pathname;
    try {
      if (req.method === 'GET' && path === '/key') return json({ ok: true, key: (await vapid(env)).pub });
      if (req.method !== 'POST') return json({ ok: false }, 404);
      const raw = await req.text();
      if (raw.length > 8000) return json({ ok: false }, 413);
      const b = JSON.parse(raw);
      const who = await whoIs(b.key);
      if (!who) return json({ ok: false, error: '누구인지 확인이 안 돼요' }, 401);

      if (path === '/subscribe') {
        if (!goodSub(b.sub)) return json({ ok: false, error: '알림 주소가 이상해요' }, 400);
        const sub = { endpoint: b.sub.endpoint, keys: { p256dh: b.sub.keys.p256dh, auth: b.sub.keys.auth }, remind: who === MOM && !!b.remind };
        const name = await subName(who, sub.endpoint);
        await env.STORE.put(name, JSON.stringify(sub));
        // 같은 폰을 다른 사람 이름으로 쓰던 기록은 지움
        for (const other of [MOM, ...SONS]) if (other !== who) { const n = await subName(other, sub.endpoint); if (await env.STORE.get(n)) await env.STORE.delete(n); }
        let sent = null;
        if (b.hello) sent = await sendTo(env, name, sub, { title: '알림이 켜졌어요 🔔', body: who === MOM ? '아들들이 답장하면 이렇게 알려 드릴게요.' : '엄마가 일기를 남기면 이렇게 알려 줄게요.', tag: 'hello', url: PAGE });
        return json({ ok: true, sent });
      }
      if (path === '/unsubscribe') { await env.STORE.delete(await subName(who, String(b.endpoint || ''))); return json({ ok: true }); }
      if (path === '/notify') {
        const c = compose(who, b);
        if (!c) return json({ ok: false, error: '알 수 없는 알림' }, 400);
        if (who === MOM && (b.kind === 'entry' || b.kind === 'answer')) await env.STORE.put('last', today());
        const res = await Promise.all(c.to.map(async w => [w, await push(env, w, c.msg)]));
        return json({ ok: true, got: res.filter(x => x[1]).map(x => x[0]), missed: res.filter(x => !x[1]).map(x => x[0]) });
      }
      return json({ ok: false }, 404);
    } catch (e) { return json({ ok: false, error: '알림을 처리하지 못했어요' }, 500); }
  },
  async scheduled(ev, env) {
    if (await env.STORE.get('last') === today()) return;
    const list = (await subsOf(env, MOM)).filter(x => x.sub.remind);
    await Promise.all(list.map(x => sendTo(env, x.name, x.sub, { title: '엄마, 오늘 하루는 어땠어요?', body: '버튼 한 번 누르고 말만 하면 돼요.', tag: 'evening', url: PAGE })));
  },
};
