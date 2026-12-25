/**
 * 엄마의 일기장 — 서버 코드 (글 + 목소리)
 * 화면: https://odh-dev.github.io/mom-diary/  (엄마·동탁·동학 모두 같은 링크)
 * 이름을 고르고 가족 비밀번호를 넣어요: 엄마는 쓰기, 아들은 읽기·반응·답장
 */

// ▼ 비밀번호와 열쇠는 코드에 적지 않고 "스크립트 속성"에 넣어 둬요 (코드가 공개 저장소에 있어서).
//   Apps Script 편집기 → 프로젝트 설정(⚙️) → 스크립트 속성
//   FAMILY_PIN : 가족이 같이 쓰는 비밀번호 (이름은 화면에서 고름). 있으면 PINS는 쓰지 않음
//   PINS       : FAMILY_PIN이 없을 때만. {"비밀번호":"이름", ...} 형태의 JSON
//   속성이 비어 있으면 아무도 들어오지 못해요 (열려 버리지 않게).
let secrets_ = null;
function secrets_get_() {
  if (secrets_) return secrets_;
  const p = PropertiesService.getScriptProperties();
  let pins = {};
  try { pins = JSON.parse(p.getProperty('PINS') || '{}') || {}; } catch (e) { pins = {}; }
  const family = String(p.getProperty('FAMILY_PIN') || '').trim();
  // [비밀번호, 이름] 목록
  const list = family ? [MOM].concat(SONS).map(n => [family, n])
    : Object.keys(pins).map(k => [k, String(pins[k])]);
  secrets_ = { list: list };
  return secrets_;
}

/**
 * 누구인지 알아보기. 열쇠는 두 가지:
 *  - 비밀번호 네 자리 (처음 들어올 때 한 번)
 *  - 출입증 't.…' (login이 내주는 긴 값. 폰에는 비밀번호 대신 이것만 저장)
 * 비밀번호를 여러 번 틀리면 잠시 비밀번호 입장을 막음. 출입증을 가진 폰은 그동안에도 그대로 쓸 수 있음.
 */
const FAIL_LIMIT = 20;              // 6시간 동안 틀려도 되는 횟수 (모두 합쳐서)
const memoWho_ = {};
function whoOf_(key, name) {
  const k = String(key || '');
  if (!k) return '';
  const memo = k + '|' + (name || '');
  if (!Object.prototype.hasOwnProperty.call(memoWho_, memo)) memoWho_[memo] = lookupWho_(k, name);
  return memoWho_[memo];
}
function lookupWho_(k, name) {
  const list = secrets_get_().list;
  if (k.indexOf('t.') === 0) {
    const hit = list.filter(x => tokenFor_(x[0], x[1]) === k)[0];
    return hit ? hit[1] : '';
  }
  const cache = CacheService.getScriptCache();
  const slot = 'fail:' + Math.floor(Date.now() / 21600000);
  const fails = Number(cache.get(slot) || 0);
  if (fails >= FAIL_LIMIT) throw new Error('비밀번호가 여러 번 틀려서 잠깐 잠갔어요. 몇 시간 뒤에 다시 해 주세요.');
  const same = list.filter(x => x[0] === k);
  const hit = name ? same.filter(x => x[1] === name)[0] : (same.length === 1 ? same[0] : null);
  if (hit) return hit[1];
  cache.put(slot, String(fails + 1), 21600);
  return '';
}
/** 비밀번호를 바꾸면 그 사람의 출입증도 저절로 못 쓰게 됨 */
function tokenFor_(pin, name) {
  const props = PropertiesService.getScriptProperties();
  let secret = secrets_.token || props.getProperty('TOKEN_SECRET');
  if (!secret) { secret = Utilities.getUuid() + Utilities.getUuid(); props.setProperty('TOKEN_SECRET', secret); }
  secrets_.token = secret;
  const sig = Utilities.computeHmacSha256Signature(name + '|' + pin, secret, Utilities.Charset.UTF_8);
  return 't.' + Utilities.base64EncodeWebSafe(sig).replace(/=+$/, '');
}
/** 들어오기: 맞으면 이름과 출입증 */
function login(key, name) {
  const who = whoOf_(key, name ? String(name) : '');
  if (!who) return { ok: false };
  if (String(key).indexOf('t.') === 0) return { ok: true, who: who, token: String(key) };
  return { ok: true, who: who, token: tokenFor_(String(key), who) };
}

// 일기가 저장될 구글 시트의 ID (시트 주소의 /d/ 와 /edit 사이)
const SHEET_ID = '18jWRnhaey0bWf3UxWTiMGQXIqi8zdfrRNghwNyD8XnA';
const SHEET_NAME = '일기';
const FOLDER_NAME = '엄마의 일기장 녹음';
const TZ = 'Asia/Seoul';
const HEADERS = ['id', '날짜', '날씨', '기분', '내용', '처음 쓴 시각', '고친 시각', '녹음 파일', '사진 파일'];
const MOM_RECENT = 14;              // 엄마 화면에 보여줄 최근 일기 수
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const MAX_PHOTO_BYTES = 6 * 1024 * 1024;
const MAX_REPLY_AUDIO_BYTES = 6 * 1024 * 1024;
const SOCIAL_SHEET = '반응';
const SOCIAL_HEADERS = ['시각', '일기id', '누가', '종류', '내용'];
const SONS = ['동탁', '동학'];
const MOM = '엄마';
const REACTIONS = ['❤️', '😂', '👍', '🥲'];

function doGet(e) {
  return HtmlService.createHtmlOutput('<meta name="viewport" content="width=device-width,initial-scale=1"><p style="font:18px sans-serif;padding:24px">엄마의 일기장 주소가 바뀌었어요. 새 링크로 열어 주세요.</p>').setTitle('엄마의 일기장');
}

/** 외부에 올린 화면(웹에서 바로 녹음)이 부르는 저장 창구 */
const API_FNS = { getRecent: getRecent, getAllForFamily: getAllForFamily, saveEntry: saveEntry, deleteEntry: deleteEntry,
                  login: login, getAudio: getAudio, getPhoto: getPhoto, getReplyAudio: getReplyAudio,
                  markRead: markRead, markHeard: markHeard, react: react, reply: reply, deleteReply: deleteReply, sayHi: sayHi,
                  ask: ask, getQuestions: getQuestions, dismissQuestion: dismissQuestion };
// 함수 안에서 비밀번호로 누구인지 직접 확인하는 것들
const FAMILY_FNS = ['login', 'getAllForFamily', 'markRead', 'markHeard', 'react', 'reply', 'deleteReply', 'getReplyAudio', 'sayHi', 'ask', 'getQuestions'];
function doPost(e) {
  let out;
  try {
    const req = JSON.parse(e.postData.contents);
    const fn = API_FNS[req.fn];
    if (!fn) throw new Error('알 수 없는 요청');
    const isMom = whoOf_(req.key) === MOM;
    const args = req.args || [];
    if (FAMILY_FNS.indexOf(req.fn) >= 0) { /* 함수 안에서 가족 비밀번호로 확인 */ }
    else if (req.fn === 'getAudio' || req.fn === 'getPhoto') { if (!isMom && !whoOf_(args[1])) throw new Error('권한이 없어요'); }
    else if (!isMom) throw new Error('권한이 없어요');
    out = { ok: true, result: fn.apply(null, args) };
  } catch (err) {
    out = { ok: false, error: String(err && err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function sheet_() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(HEADERS);
    sh.setFrozenRows(1);
    sh.getRange('A:A').setNumberFormat('@');
    sh.getRange('B:B').setNumberFormat('@');
    sh.setColumnWidth(5, 420);
  } else if (sh.getRange(1, HEADERS.length).getDisplayValue() !== HEADERS[HEADERS.length - 1]) {
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
  }
  // id·날짜·시각 칸은 글자 그대로 (시트가 날짜/숫자로 바꾸지 않게) — 한 번만
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('FMT') !== '2') {
    ['A:A', 'B:B', 'F:G'].forEach(a => sh.getRange(a).setNumberFormat('@'));
    props.setProperty('FMT', '2');
  }
  return sh;
}

function folder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('FOLDER_ID');
  if (id) {
    try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) {}
  }
  const f = DriveApp.createFolder(FOLDER_NAME);
  props.setProperty('FOLDER_ID', f.getId());
  return f;
}

/** 시트가 글을 수식·날짜·숫자로 바꾸지 않게 ("11/8", "3-4" 같은 글도 쓴 그대로) */
function plain_(t) { return t ? "'" + t : t; }

function now_() {
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm');
}

function readAll_() {
  const sh = sheet_();
  const last = sh.getLastRow();
  if (last < 2) return [];
  const rows = sh.getRange(2, 1, last - 1, HEADERS.length).getDisplayValues();
  const social = readSocial_();
  return rows
    .filter(r => r[0] && (r[3] || r[4] || r[7] || r[8]))   // 기분만 남긴 날도 한 장
    .map(r => ({ id: r[0], date: r[1], weather: r[2], mood: r[3], text: r[4],
                 createdAt: r[5], editedAt: r[6], hasAudio: !!r[7], hasPhoto: !!r[8] }))
    .map(e => Object.assign(e, social.byId[e.id] || { reads: {}, heard: {}, reacts: {}, replies: [] },
                            social.answerOf[e.id] ? { question: social.answerOf[e.id] } : {}))
    .sort((a, b) => a.date === b.date ? (a.createdAt < b.createdAt ? 1 : -1) : (a.date < b.date ? 1 : -1));
}

/** 엄마 화면: 최근 일기 */
function getRecent() {
  return readAll_().slice(0, MOM_RECENT);
}

/** 가족 화면: 비밀번호가 맞을 때만 전체 */
function getAllForFamily(pin, visit) {
  const who = whoOf_(pin);
  if (!who) return { ok: false };
  if (visit && SONS.indexOf(who) >= 0) markVisit_(who);
  const r = { ok: true, who: who, entries: readAll_(), his: readHis_() };
  if (who === MOM) r.visits = visits_();   // '다녀갔어요'는 엄마 화면에만
  return r;
}

/** 아들이 일기장을 연 마지막 시각 (엄마 화면의 '다녀갔어요') */
function visits_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('VISITS') || '{}') || {}; } catch (e) { return {}; } }
function markVisit_(who) {
  try { const v = visits_(); v[who] = now_(); PropertiesService.getScriptProperties().setProperty('VISITS', JSON.stringify(v)); } catch (e) {}
}

/** 아들이 한 번 눌러 보내는 오늘의 안부. 정해 둔 문장만 (하루 한 개, 다시 누르면 바뀜) */
const HIS = ['밥 잘 먹었어요 🍚', '일 잘 하고 있어요 💪', '잘 지내요 👍', '오늘은 좀 피곤해요 😴'];
function readHis_() {
  const from = Utilities.formatDate(new Date(Date.now() - 7 * 86400000), TZ, 'yyyy-MM-dd');
  return socialRows_(socialSheet_()).filter(r => r[3] === 'hi' && r[1].slice(2) >= from).map(r => ({ who: r[2], date: r[1].slice(2), text: r[4], time: r[0] }));
}
function sayHi(pin, who, text) {
  checkFamily_(pin, who);
  if (HIS.indexOf(String(text)) < 0) throw new Error('보낼 수 없는 안부예요');
  const t = now_(), key = 'h-' + t.slice(0, 10);
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const sh = socialSheet_(), i = socialRows_(sh).findIndex(r => r[1] === key && r[2] === who && r[3] === 'hi');
    if (i >= 0) sh.getRange(i + 2, 1, 1, SOCIAL_HEADERS.length).setValues([[t, key, who, 'hi', plain_(text)]]);
    else sh.appendRow([t, key, who, 'hi', plain_(text)]);
  } finally { lock.releaseLock(); }
  return { who: who, date: t.slice(0, 10), text: text, time: t };
}

/** 재생용 녹음 불러오기. 가족은 비밀번호, 엄마 화면은 최근 일기만 */
function getAudio(entryId, pin) { return getFile_(entryId, pin, 8, '녹음'); }

/** 사진 불러오기 (녹음과 같은 규칙) */
function getPhoto(entryId, pin) { return getFile_(entryId, pin, 9, '사진'); }

function getFile_(entryId, pin, col, label) {
  if (!whoOf_(pin)) {
    const recent = getRecent().map(e => e.id);
    if (recent.indexOf(String(entryId)) < 0) throw new Error('볼 수 없는 ' + label + '이에요');
  }
  const sh = sheet_();
  const row = findRow_(sh, entryId);
  if (!row) throw new Error(label + '을 찾지 못했어요');
  const fileId = sh.getRange(row, col).getDisplayValue();
  if (!fileId) throw new Error(label + '이 없어요');
  const blob = DriveApp.getFileById(fileId).getBlob();
  return { mime: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
}

function saveAudio_(audio, date, id) {
  const bytes = Utilities.base64Decode(String(audio.data));
  if (bytes.length > MAX_AUDIO_BYTES) throw new Error('녹음이 너무 길어요');
  const mime = String(audio.mime || 'audio/mp4').slice(0, 60);
  const ext = (String(audio.name || '').match(/\.([a-z0-9]{2,5})$/i) || [, mime.indexOf('webm') >= 0 ? 'webm' : 'm4a'])[1];
  const name = date + '_' + id + '.' + ext;
  return folder_().createFile(Utilities.newBlob(bytes, mime, name)).getId();
}

function savePhoto_(photo, date, id) {
  const bytes = Utilities.base64Decode(String(photo.data));
  if (bytes.length > MAX_PHOTO_BYTES) throw new Error('사진이 너무 커요');
  const mime = /^image\/(jpeg|png|webp)$/.test(String(photo.mime)) ? String(photo.mime) : 'image/jpeg';
  const name = date + '_' + id + '_사진.' + (mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg');
  return folder_().createFile(Utilities.newBlob(bytes, mime, name)).getId();
}

function trashFile_(fileId) {
  if (!fileId) return;
  try { DriveApp.getFileById(fileId).setTrashed(true); } catch (e) {}
}

/**
 * 저장(새 일기) 또는 고치기.
 * 새 일기도 화면이 id를 미리 정해서 보냄(isNew) → 저장은 됐는데 답이 끊겨서 다시 보내도 두 번 저장되지 않음
 */
function saveEntry(entry) {
  entry = entry || {};
  const text = String(entry.text || '').trim();
  if (text.length > 20000) throw new Error('일기가 너무 길어요');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(entry.date) ? entry.date
    : Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const weather = String(entry.weather || '').slice(0, 10);
  const mood = String(entry.mood || '').slice(0, 10);
  const hasNewAudio = !!(entry.audio && entry.audio.data);
  const hasNewPhoto = !!(entry.photo && entry.photo.data);
  const id = /^[0-9a-f]{8}$/.test(String(entry.id || '')) ? String(entry.id) : Utilities.getUuid().replace(/-/g, '').slice(0, 8);
  const answer = /^q-[0-9a-f]{6,12}$/.test(String(entry.answer || '')) ? String(entry.answer) : '';

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = sheet_();
    if (entry.id) {
      const row = findRow_(sh, entry.id);
      if (row) {
        let fileId = sh.getRange(row, 8).getDisplayValue();
        let photoId = sh.getRange(row, 9).getDisplayValue();
        if (!text && !mood && !(hasNewAudio || (fileId && !entry.removeAudio)) && !(hasNewPhoto || (photoId && !entry.removePhoto)))
          throw new Error('글·목소리·사진 중 하나는 있어야 해요');
        // 새 파일을 먼저 저장하고, 시트까지 고친 다음에 옛 파일을 휴지통으로 (중간에 실패해도 옛 목소리·사진이 남게)
        const oldFile = fileId, oldPhoto = photoId;
        if (hasNewAudio) fileId = saveAudio_(entry.audio, date, entry.id); else if (entry.removeAudio) fileId = '';
        if (hasNewPhoto) photoId = savePhoto_(entry.photo, date, entry.id); else if (entry.removePhoto) photoId = '';
        sh.getRange(row, 2, 1, 4).setValues([[date, weather, mood, plain_(text)]]);
        sh.getRange(row, 7, 1, 3).setValues([[entry.isNew ? '' : now_(), fileId, photoId]]);
        if (oldFile !== fileId) trashFile_(oldFile);
        if (oldPhoto !== photoId) trashFile_(oldPhoto);
        if (answer) linkAnswer_(answer, entry.id);
        return { id: entry.id };
      }
    }
    // 기분만 눌러서 남기는 것도 됨 (말하기 귀찮은 날)
    if (!text && !mood && !hasNewAudio && !hasNewPhoto) throw new Error('글·목소리·사진·기분 중 하나는 있어야 해요');
    const fileId = hasNewAudio ? saveAudio_(entry.audio, date, id) : '';
    const photoId = hasNewPhoto ? savePhoto_(entry.photo, date, id) : '';
    sh.appendRow([id, date, weather, mood, plain_(text), now_(), '', fileId, photoId]);
    if (answer) linkAnswer_(answer, id);
    return { id };
  } finally {
    lock.releaseLock();
  }
}

function deleteEntry(id) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sh = sheet_();
    const row = findRow_(sh, id);
    if (row) {
      trashFile_(sh.getRange(row, 8).getDisplayValue());
      trashFile_(sh.getRange(row, 9).getDisplayValue());
      sh.deleteRow(row);
      removeSocial_(id);
    }
    return true;
  } finally {
    lock.releaseLock();
  }
}

function findRow_(sh, id) {
  const last = sh.getLastRow();
  if (last < 2) return 0;
  const ids = sh.getRange(2, 1, last - 1, 1).getDisplayValues();
  for (let i = 0; i < ids.length; i++) if (ids[i][0] === String(id)) return i + 2;
  return 0;
}


/* ---------- 아들들의 읽음 · 반응 · 답장 · 질문 (+ 엄마의 답장) ---------- */
function socialSheet_() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  let sh = ss.getSheetByName(SOCIAL_SHEET);
  if (!sh) {
    sh = ss.insertSheet(SOCIAL_SHEET);
    sh.appendRow(SOCIAL_HEADERS);
    sh.setFrozenRows(1);
    sh.getRange('A:C').setNumberFormat('@');
    sh.setColumnWidth(5, 360);
  }
  return sh;
}

function socialRows_(sh) {
  const last = sh.getLastRow();
  return last < 2 ? [] : sh.getRange(2, 1, last - 1, SOCIAL_HEADERS.length).getDisplayValues();
}

function readSocial_() {
  const byId = {}, asks = {}, answerOf = {};
  const rows = socialRows_(socialSheet_());
  rows.forEach(r => { if (r[3] === 'ask') asks[r[1]] = { id: r[1], who: r[2], text: r[4], time: r[0] }; });
  rows.forEach(r => {
    const [time, id, who, kind, val] = r;
    if (!id) return;
    if (kind === 'ask' || kind === 'dismiss' || kind === 'hi') return;
    if (kind === 'answer') { if (asks[id] && val) answerOf[val] = asks[id]; return; }
    const o = byId[id] || (byId[id] = { reads: {}, heard: {}, reacts: {}, replies: [] });
    if (kind === 'read') o.reads[who] = time;
    else if (kind === 'heard') o.heard[who] = time;
    else if (kind === 'react') o.reacts[who] = { emoji: val, time: time };
    else if (kind === 'reply') o.replies.push({ who: who, text: val, time: time });
    else if (kind === 'voice') o.replies.push({ who: who, text: '', time: time, voice: val });
  });
  return { byId: byId, answerOf: answerOf };
}

function checkFamily_(pin, who) {
  if (!whoOf_(pin)) throw new Error('비밀번호가 맞지 않아요');
  if (whoOf_(pin) !== String(who) || SONS.indexOf(String(who)) < 0) throw new Error('누구인지 확인이 안 돼요');
}

/** 아들이 편지를 열면 읽음 표시 */
function markRead(pin, who, ids) {
  checkFamily_(pin, who);
  ids = (ids || []).map(String).slice(0, 500);
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const sh = socialSheet_();
    const done = {};
    socialRows_(sh).forEach(r => { if (r[3] === 'read' && r[2] === who) done[r[1]] = true; });
    const t = now_();
    const add = ids.filter(id => !done[id]).map(id => [t, id, who, 'read', '']);
    if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, SOCIAL_HEADERS.length).setValues(add);
    return add.length;
  } finally { lock.releaseLock(); }
}

/** 아들이 엄마 목소리를 끝까지(거의) 들으면 '들었어요' 표시 */
function markHeard(pin, who, id) {
  checkFamily_(pin, who);
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const sh = socialSheet_();
    if (socialRows_(sh).some(r => r[1] === String(id) && r[2] === who && r[3] === 'heard')) return false;
    sh.appendRow([now_(), String(id), who, 'heard', '']);
    return true;
  } finally { lock.releaseLock(); }
}

/** 한 번 누르는 반응 (같은 걸 다시 누르면 취소) */
function react(pin, who, id, emoji) {
  checkFamily_(pin, who);
  if (REACTIONS.indexOf(emoji) < 0) throw new Error('알 수 없는 반응');
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const sh = socialSheet_();
    const rows = socialRows_(sh);
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i][1] === String(id) && rows[i][2] === who && rows[i][3] === 'react') {
        if (rows[i][4] === emoji) { sh.deleteRow(i + 2); return { emoji: '' }; }
        sh.getRange(i + 2, 1, 1, SOCIAL_HEADERS.length).setValues([[now_(), String(id), who, 'react', emoji]]);
        return { emoji: emoji };
      }
    }
    sh.appendRow([now_(), String(id), who, 'react', emoji]);
    return { emoji: emoji };
  } finally { lock.releaseLock(); }
}

/** 짧은 답장: 글 또는 목소리 (아들들, 그리고 엄마가 거기에 다시 답할 때) */
function checkWriter_(pin, who) {
  if (!whoOf_(pin)) throw new Error('비밀번호가 맞지 않아요');
  if (whoOf_(pin) !== String(who) || (SONS.indexOf(String(who)) < 0 && who !== MOM)) throw new Error('누구인지 확인이 안 돼요');
}
function reply(pin, who, id, text, audio) {
  checkWriter_(pin, who);
  text = String(text || '').trim();
  const hasAudio = !!(audio && audio.data);
  if (!text && !hasAudio) throw new Error('답장이 비어 있어요');
  if (text.length > 300) text = text.slice(0, 300);
  if (hasAudio && String(audio.data).length * 0.75 > MAX_REPLY_AUDIO_BYTES) throw new Error('녹음이 너무 길어요');
  const t = now_();
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    if (!findRow_(sheet_(), id)) throw new Error('이미 지워진 일기예요');
    if (hasAudio) {
      const fileId = saveAudio_(audio, t.slice(0, 10), String(id) + '_답장_' + who);
      socialSheet_().appendRow([t, String(id), who, 'voice', fileId]);
      return { who: who, text: '', time: t, voice: fileId };
    }
    socialSheet_().appendRow([t, String(id), who, 'reply', plain_(text)]);
  } finally { lock.releaseLock(); }
  return { who: who, text: text, time: t };
}

/** 내가 남긴 답장 지우기 (남의 답장은 못 지움) */
function deleteReply(pin, who, id, r) {
  checkWriter_(pin, who);
  r = r || {};
  const kind = r.voice ? 'voice' : 'reply', val = String(r.voice || r.text || '');
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const sh = socialSheet_(), rows = socialRows_(sh);
    for (let i = rows.length - 1; i >= 0; i--) {
      const x = rows[i];
      if (x[1] === String(id) && x[2] === who && x[3] === kind && x[0] === String(r.time) && x[4] === val) {
        if (kind === 'voice') trashFile_(val);
        sh.deleteRow(i + 2);
        return true;
      }
    }
    return false;
  } finally { lock.releaseLock(); }
}

/** 목소리 답장 듣기 (답장 목록에 있는 파일만) */
function getReplyAudio(pin, fileId) {
  if (!whoOf_(pin)) throw new Error('비밀번호가 맞지 않아요');
  if (!socialRows_(socialSheet_()).some(r => r[3] === 'voice' && r[4] === String(fileId))) throw new Error('녹음을 찾지 못했어요');
  const blob = DriveApp.getFileById(String(fileId)).getBlob();
  return { mime: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
}

function removeSocial_(id) {
  const sh = socialSheet_();
  const rows = socialRows_(sh);
  // 일기에 달린 것 + 이 일기로 답했던 표시(질문은 다시 '안 답함'으로 돌아감)
  for (let i = rows.length - 1; i >= 0; i--)
    if (rows[i][1] === String(id) || (rows[i][3] === 'answer' && rows[i][4] === String(id))) {
      if (rows[i][3] === 'voice') trashFile_(rows[i][4]);
      sh.deleteRow(i + 2);
    }
}

/** 아들이 엄마한테 질문 남기기 */
function ask(pin, who, text) {
  checkFamily_(pin, who);
  text = String(text || '').trim();
  if (!text) throw new Error('질문이 비어 있어요');
  if (text.length > 120) text = text.slice(0, 120);
  const q = { id: 'q-' + Utilities.getUuid().replace(/-/g, '').slice(0, 8), who: who, text: text, time: now_() };
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try { socialSheet_().appendRow([q.time, q.id, who, 'ask', plain_(text)]); } finally { lock.releaseLock(); }
  return q;
}

/** 질문 목록 (가족 모두). 답한 일기 id, 넘긴 여부 포함. 최신순 */
function getQuestions(pin) {
  if (!whoOf_(pin)) throw new Error('비밀번호가 맞지 않아요');
  const rows = socialRows_(socialSheet_());
  const map = {}, list = [];
  rows.forEach(r => {
    if (r[3] === 'ask') { const q = { id: r[1], who: r[2], text: r[4], time: r[0], answer: '', answeredAt: '', dismissed: false }; map[r[1]] = q; list.push(q); }
  });
  rows.forEach(r => {
    const q = map[r[1]]; if (!q) return;
    if (r[3] === 'answer') { q.answer = r[4]; q.answeredAt = r[0]; }
    else if (r[3] === 'dismiss') q.dismissed = true;
  });
  return list.reverse().slice(0, 60);
}

/** 엄마: 질문을 '다음에'로 넘기기 */
function dismissQuestion(qid) {
  qid = String(qid || '');
  if (!/^q-/.test(qid)) throw new Error('알 수 없는 질문');
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try { socialSheet_().appendRow([now_(), qid, MOM, 'dismiss', '']); } finally { lock.releaseLock(); }
  return true;
}

/** 엄마가 일기로 질문에 답하면 연결 (같은 질문은 마지막 답만) */
function linkAnswer_(qid, entryId) {
  const sh = socialSheet_();
  const rows = socialRows_(sh);
  let asked = false;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i][1] === qid && rows[i][3] === 'ask') asked = true;
    if (rows[i][1] === qid && rows[i][3] === 'answer') sh.deleteRow(i + 2);
  }
  if (asked) sh.appendRow([now_(), qid, MOM, 'answer', String(entryId)]);
}
