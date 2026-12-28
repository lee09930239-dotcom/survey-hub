/**
 * 問卷工具 survey-hub — 伺服器程式（由 gas/Loader.gs 從 GitHub 載入，不用貼）
 * 指令碼屬性：ADMIN_KEY（後台密碼）、GEMINI_API_KEY、NOTION_KEY
 *   選填：NOTION_DB（問卷資料庫 ID）、GEMINI_MODEL、DATA_FOLDER（自動建立）
 * 資料：Google Drive「問卷工具資料」資料夾（每份問卷一個 JSON＋客戶原始檔）
 */
const SERVER_VER = '2026-12-08a';
const STOPPED = true;   // 停用中（2026-12-28）。恢復時改成 false，約 5 分鐘後生效
const DEFAULT_NOTION_DB = '429b79df8eac8166a6f5c0fc4910d680';
const DEPTS = { safety: '安全衛生', finance: '財務', hr: '人事・勞務', quality: '品質', construction: '施工・實績', general: '公司概要・總務', csr: '倫理・CSR・資安', other: '其他' };
const DEPT_TO_NOTION = { safety: '安全衛生', finance: '財務', hr: '公司概要', quality: '品質', construction: '實績・分包', general: '公司概要', csr: '倫理・CSR', other: '手續・其他' };

/* ---------- 入口 ---------- */
function doPost(e) {
  if (STOPPED) return ContentService.createTextOutput(JSON.stringify({ ok: false, error: '這個工具已停用（2026-12-28），需要的人請聯絡營業部' })).setMimeType(ContentService.MimeType.JSON);
  let p = {};
  try { p = JSON.parse(e.postData.contents); } catch (x) { return out_({ ok: false, error: '格式不對' }); }
  try {
    const pub = { form: form_, submit: submit_ };
    if (pub[p.action]) return out_(pub[p.action](p));
    if (!prop_('ADMIN_KEY') || p.key !== prop_('ADMIN_KEY')) return out_({ ok: false, error: '密碼不對', auth: false });
    const adm = { ping: ping_, list: list_, get: get_, save: save_, del: del_, uploadOrig: uploadOrig_, getOrig: getOrig_,
      extract: extract_, prefill: prefill_, normalize: normalize_, fillFromDone: fillFromDone_, confirm: confirm_, preview: preview_, undo: undo_, queue: queue_, work: work_, wide: wide_ };
    if (!adm[p.action]) return out_({ ok: false, error: '沒有這個功能：' + p.action });
    return out_(adm[p.action](p));
  } catch (err) {
    return out_({ ok: false, error: String(err && err.message || err) });
  }
}
function workAll() { try { work_({}); } catch (e) { console.log(e); } }
function setup() { folder_(); console.log('OK 資料夾：' + folder_().getUrl() + '\n' + JSON.stringify(ping_({}))); }
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function prop_(k, d) { const v = PropertiesService.getScriptProperties().getProperty(k); return v == null || v === '' ? (d == null ? '' : d) : v; }
function rid_(n) { return Utilities.getUuid().replace(/-/g, '').slice(0, n || 10); }
function now_() { return new Date().toISOString(); }

/* ---------- 資料存放（Drive） ---------- */
function folder_() {
  const id = prop_('DATA_FOLDER');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const f = DriveApp.createFolder('問卷工具資料');
  PropertiesService.getScriptProperties().setProperty('DATA_FOLDER', f.getId());
  return f;
}
function sFile_(id) { const it = folder_().getFilesByName('survey_' + id + '.json'); return it.hasNext() ? it.next() : null; }
function load_(id) { const f = sFile_(String(id || '')); if (!f) throw new Error('找不到這份問卷'); return JSON.parse(f.getBlob().getDataAsString('UTF-8')); }
function store_(s) {
  s.updated = now_();
  const f = sFile_(s.id), txt = JSON.stringify(s);
  if (f) f.setContent(txt); else folder_().createFile('survey_' + s.id + '.json', txt, 'application/json');
  return s;
}
function withLock_(fn) { const l = LockService.getScriptLock(); l.waitLock(20000); try { return fn(); } finally { l.releaseLock(); } }
function summary_(s) {
  const it = s.items.filter(i => !i.off), by = {};
  it.forEach(i => { const d = by[i.dept] = by[i.dept] || { t: 0, r: 0, need: 0 }; d.t++; if (i.reply) d.r++; if (i.need) d.need++; });
  return { id: s.id, name: s.name, customer: s.customer, deadline: s.deadline, updated: s.updated, total: it.length, test: !!s.test, job: s.job ? { state: s.job.state, done: s.job.done, total: s.job.total } : null,
    replied: it.filter(i => i.reply).length, confirmed: it.filter(i => i.notionDone).length, need: it.filter(i => i.need).length, by: by };
}

/* ---------- 後台 ---------- */
function ping_() {
  let notion = '未設定 NOTION_KEY';
  if (prop_('NOTION_KEY')) { try { notion = '可讀取，資料庫 ' + notionRows_().length + ' 題'; } catch (e) { notion = '連不上：' + e.message; } }
  return { ok: true, ver: SERVER_VER, gemini: geminiKeys_().length ? '已設定' : '未設定 GEMINI_API_KEY', notion: notion, folder: folder_().getUrl() };
}
function list_() {
  const out = [], it = folder_().getFiles();
  while (it.hasNext()) { const f = it.next(); if (/^survey_.+\.json$/.test(f.getName())) { try { out.push(summary_(JSON.parse(f.getBlob().getDataAsString('UTF-8')))); } catch (e) {} } }
  out.sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
  return { ok: true, list: out, ver: SERVER_VER };
}
function get_(p) {
  const s = load_(p.id);
  if (p.rev && p.rev === s.updated) return { ok: true, same: true, ver: SERVER_VER };
  return { ok: true, survey: s, ver: SERVER_VER };
}
// 新增或更新（題目清單、預填答案、最終答案）。部門的回覆以伺服器上的為準，不會被蓋掉
function save_(p) {
  return withLock_(() => {
    const n = p.survey || {};
    let s;
    if (!n.id) s = { id: rid_(8), created: now_(), tokens: {}, files: [], items: [] };
    else s = load_(n.id);
    ['name', 'customer', 'deadline', 'files', 'closed', 'test'].forEach(k => { if (n[k] !== undefined) s[k] = n[k]; });
    if (Array.isArray(n.items)) {
      const old = {}; s.items.forEach(i => old[i.k] = i);
      const seen = {}; n.items.forEach(i => { if (i.k) seen[i.k] = 1; });
      s.items = n.items.map(i => {
        const o = old[i.k] || {};
        return Object.assign({}, i, { k: i.k || rid_(8), reply: o.reply || null, replies: o.replies || [], notionDone: i.notionDone || o.notionDone || '' });
      });
      if (s.job && s.job.state !== 'done') Object.keys(old).forEach(k => { if (!seen[k] && old[k].fromJob) s.items.push(old[k]); });
    }
    Object.keys(DEPTS).forEach(d => { if (!s.tokens[d]) s.tokens[d] = rid_(16); });
    return { ok: true, survey: store_(s) };
  });
}
function del_(p) {
  const f = sFile_(p.id); if (f) f.setTrashed(true);
  const it = folder_().searchFiles("title contains 'orig_" + String(p.id).replace(/[^\w-]/g, '') + "_' and trashed = false");
  while (it.hasNext()) it.next().setTrashed(true);
  return { ok: true };
}
function uploadOrig_(p) {
  const blob = Utilities.newBlob(Utilities.base64Decode(p.b64), p.mime || 'application/octet-stream', 'orig_' + p.id + '_' + p.name);
  const f = folder_().createFile(blob);
  return { ok: true, fileId: f.getId() };
}
function getOrig_(p) { return { ok: true, b64: Utilities.base64Encode(DriveApp.getFileById(p.fileId).getBlob().getBytes()) }; }

/* ---------- 部門填寫（免登入，靠連結裡的 token） ---------- */
function checkTok_(s, p) { if (!p.d || !s.tokens || s.tokens[p.d] !== p.t) throw new Error('連結不對或已失效，請向負責人重新索取'); }
function form_(p) {
  const s = load_(p.s); checkTok_(s, p);
  if (s.closed) return { ok: false, error: '這份問卷已結束收件' };
  const items = s.items.filter(i => !i.off && i.dept === p.d).map(i => ({ k: i.k, no: i.no, sec: i.sec, title: i.title, zh: i.zh, detail: i.detail, type: i.type,
    pre: i.pre && i.pre.v ? (i.pre.wide ? '【参考・要確認／參考，請確認】' : '') + i.pre.v : '', need: !!i.need, reply: i.reply ? { v: i.reply.v, change: i.reply.change, note: i.reply.note } : null }));
  return { ok: true, name: s.name, customer: s.customer, deadline: s.deadline, dept: p.d, dn: DEPTS[p.d] || p.d, items: items, by: (s.lastBy || {})[p.d] || '' };
}
function submit_(p) {
  return withLock_(() => {
    const s = load_(p.s); checkTok_(s, p);
    if (s.closed) return { ok: false, error: '這份問卷已結束收件' };
    const by = String(p.by || '').slice(0, 40), at = now_(), map = {};
    (p.answers || []).forEach(a => map[a.k] = a);
    let n = 0;
    s.items.forEach(i => {
      const a = map[i.k]; if (!a || i.dept !== p.d) return;
      const r = { v: String(a.v || '').slice(0, 3000), change: String(a.change || '').slice(0, 3000), note: String(a.note || '').slice(0, 1000), by: by, at: at };
      if (!r.v && !r.change && !r.note && !i.reply) return;
      i.replies = (i.replies || []).concat([r]).slice(-5);
      i.reply = r; i.ai = null; n++;
    });
    s.lastBy = s.lastBy || {}; s.lastBy[p.d] = by;
    store_(s);
    return { ok: true, saved: n };
  });
}

/* ---------- AI：讀需求 ---------- */
function extract_(p) {
  const prompt = `你是日本半導體廠務工程公司（協力廠商）的業務助理。客戶寄來資格審查／調查問卷的文件，請找出「客戶要求我們回答或提供的每一個項目」。
規則：
- 一個要回答的格子或要提交的文件＝一個項目。說明文字、範例、表頭不算。
- no：客戶的編號（例 1-2、No.5、Q3、(2)），沒有就空字串。sec：所屬大項標題（例「1-2 HSE」「安全衛生」）。
- title：題目原文（保留原語言，太長可精簡到 150 字內）。zh：繁體中文簡短翻譯（30 字內）。detail：補充說明（填寫條件、單位、期間），沒有就空。
- dept 只能是：safety(安全衛生、災害、HSE、環境)、finance(財務、決算、銀行、保險)、hr(員工數、勞動、教育訓練、人權)、quality(品質、檢查、ISO9001)、construction(施工實績、建設業許可、協力廠商、設備工具)、general(公司名、地址、代表、資本、股東、組織、聯絡窗口)、csr(倫理、法遵、反貪腐、反社、資安、個資、CSR)、other。
- type 只能是：number(件數、人數、金額、時數、比率)、yesno(有無、是否)、date、text、doc(要提交文件或附件)。
- cell：Excel 轉成的文字會寫成「工作表!C5=內容」，□＝空格。填這題應該寫答案的那一格（通常是題目右邊的□），格式「工作表名!C5」；不是 Excel 就空。
- anchor：題目在原文中連續出現的一小段文字（10～30 字，一字不改，給程式找位置用）。
只回 JSON：{"items":[{"no":"","sec":"","title":"","zh":"","detail":"","dept":"","type":"","cell":"","anchor":""}]}
檔名：${p.name}`;
  const parts = [{ text: prompt }];
  if (p.b64) parts.push({ inline_data: { mime_type: p.mime || 'application/pdf', data: p.b64 } });
  else parts.push({ text: '---- 文件內容 ----\n' + String(p.text || '').slice(0, 120000) });
  const j = gemini_(parts);
  const items = (j.items || []).filter(i => i && i.title).map(i => ({
    k: rid_(8), no: String(i.no || ''), sec: String(i.sec || ''), title: String(i.title), zh: String(i.zh || ''), detail: String(i.detail || ''),
    dept: DEPTS[i.dept] ? i.dept : 'other', type: ['number', 'yesno', 'date', 'text', 'doc'].indexOf(i.type) >= 0 ? i.type : 'text',
    src: { file: p.name, cell: String(i.cell || ''), anchor: String(i.anchor || '') }
  }));
  return { ok: true, items: items };
}

/* ---------- 背景讀取：先把文字／PDF 存到 Drive，伺服器慢慢交給 AI，手機關掉也會繼續 ---------- */
function jobFile_(id) { const it = folder_().getFilesByName('job_' + id + '.json'); return it.hasNext() ? it.next() : null; }
function queue_(p) {
  const parts = (p.parts || []).map((x, i) => ({ n: i, name: x.name, fi: x.fi || 0, text: x.text || '', b64: x.b64 || '', mime: x.mime || '' }));
  if (!parts.length) return { ok: false, error: '沒有可以讀的內容' };
  return withLock_(() => {
    const s = load_(p.id), old = jobFile_(p.id);
    let job = { list: parts, done: [] };
    if (old && p.append && s.job && s.job.state !== 'done') {
      try { const o = JSON.parse(old.getBlob().getDataAsString('UTF-8')), off = o.list.reduce((m, x) => Math.max(m, x.n + 1), 0); parts.forEach(x => x.n += off); job = { list: o.list.concat(parts), done: o.done || [] }; } catch (e) {}
    }
    if (old) old.setTrashed(true);
    folder_().createFile('job_' + p.id + '.json', JSON.stringify(job), 'application/json');
    s.job = { total: job.list.length, done: job.done.length, state: 'queued', at: now_(), beat: '', errs: (s.job && s.job.state !== 'done' && s.job.errs) || [] };
    return { ok: true, survey: store_(s) };
  });
}
// 處理排隊中的段落：每次最多跑 4.5 分鐘，沒做完就排下一次（或等網頁再叫一次）
function work_(p) {
  const t0 = Date.now();
  const ids = p && p.id ? [p.id] : (() => { const out = [], it = folder_().getFiles(); while (it.hasNext()) { const m = it.next().getName().match(/^job_(.+)\.json$/); if (m) out.push(m[1]); } return out; })();
  let left = 0;
  ids.forEach(id => {
    if (Date.now() - t0 > 240000) { left++; return; }
    const claim = withLock_(() => {
      const s = load_(id), jf = jobFile_(id);
      if (!jf || !s.job || s.job.state === 'done') return null;
      if (s.job.state === 'running' && s.job.beat && Date.now() - new Date(s.job.beat).getTime() < 100000) return null;
      s.job.state = 'running'; s.job.beat = now_(); store_(s);
      return JSON.parse(jf.getBlob().getDataAsString('UTF-8'));
    });
    if (!claim) return;
    const doneN = {};
    (claim.done || []).forEach(n => doneN[n] = 1);
    for (const part of claim.list) {
      if (doneN[part.n]) continue;
      if (Date.now() - t0 > 270000) break;
      let got = null, err = '';
      for (let t = 0; t < 2 && !got; t++) { try { got = extract_(part.b64 ? { name: part.name, b64: part.b64, mime: part.mime } : { name: part.name, text: part.text }).items; } catch (e) { err = String(e.message || e); } }
      doneN[part.n] = 1; claim.done = Object.keys(doneN).map(Number);
      withLock_(() => {
        const s = load_(id), jf = jobFile_(id);
        (got || []).forEach(x => { x.src.fi = part.fi; x.fromJob = 1; s.items.push(x); });
        s.job.done = claim.done.length; s.job.beat = now_();
        if (!got) s.job.errs = (s.job.errs || []).concat([part.name.split('/').pop() + '：' + err]).slice(-5);
        if (jf) jf.setContent(JSON.stringify(claim));
        store_(s);
      });
    }
    withLock_(() => {
      const s = load_(id), jf = jobFile_(id), all = claim.list.every(x => doneN[x.n]);
      if (all) { s.job.state = 'done'; s.job.end = now_(); if (jf) jf.setTrashed(true); s.items.forEach(i => delete i.fromJob); }
      else { s.job.state = 'paused'; left++; }
      store_(s);
    });
  });
  if (left) later_();
  return { ok: true, left: left };
}
// 新版載入器有 workAll 才能自動排下一次；舊版就等網頁打開時再接著做
function later_() {
  try {
    if (typeof LOADER_V === 'undefined') return;
    ScriptApp.getProjectTriggers().forEach(t => { if (t.getHandlerFunction() === 'workAll') ScriptApp.deleteTrigger(t); });
    ScriptApp.newTrigger('workAll').timeBased().after(60 * 1000).create();
  } catch (e) {}
}

/* ---------- Notion ---------- */
function notion_(path, method, body) {
  const r = UrlFetchApp.fetch('https://api.notion.com/v1/' + path, { method: method || 'get', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + prop_('NOTION_KEY'), 'Notion-Version': '2022-06-28' }, payload: body ? JSON.stringify(body) : undefined });
  const j = JSON.parse(r.getContentText() || '{}');
  if (r.getResponseCode() >= 300) throw new Error('Notion ' + r.getResponseCode() + '：' + (j.message || '').slice(0, 150));
  return j;
}
function txt_(v) {
  if (!v) return '';
  if (v.type === 'title') return v.title.map(x => x.plain_text).join('');
  if (v.type === 'rich_text') return v.rich_text.map(x => x.plain_text).join('');
  if (v.type === 'select') return v.select ? v.select.name : '';
  if (v.type === 'multi_select') return v.multi_select.map(x => x.name).join(',');
  return '';
}
function notionRows_() {
  const db = prop_('NOTION_DB', DEFAULT_NOTION_DB);
  let rows = [], cur = null;
  for (let k = 0; k < 10; k++) {
    const r = notion_('databases/' + db + '/query', 'post', Object.assign({ page_size: 100 }, cur ? { start_cursor: cur } : {}));
    rows = rows.concat(r.results || []); if (!r.has_more) break; cur = r.next_cursor;
  }
  return rows.map(r => ({ id: r.id, q: txt_(r.properties['題目']), a: txt_(r.properties['標準答案']), cat: txt_(r.properties['分類']), st: txt_(r.properties['狀態']), memo: txt_(r.properties['備註']) }));
}
function rt_(s) { s = String(s || ''); const out = []; for (let i = 0; i < s.length && out.length < 50; i += 1900) out.push({ type: 'text', text: { content: s.slice(i, i + 1900) } }); return out; }

// 用 Notion 問卷資料庫預填：AI 對應題目，能答的先填，答不了的標「需要回答」
function prefill_(p) {
  const s = load_(p.id), rows = notionRows_();
  const items = s.items.filter(i => !i.off);
  const lib = rows.map((r, n) => n + '｜' + r.q + '｜' + String(r.a).slice(0, 400) + (r.st === '待確認' ? '（未定案）' : '')).join('\n');
  const res = {};
  for (let b = 0; b < items.length; b += 40) {
    const chunk = items.slice(b, b + 40);
    const prompt = `下面是公司「問卷資料庫」（編號｜題目｜標準答案），以及客戶這次問卷的題目。
請對每一題判斷：資料庫裡有沒有能直接回答的資訊。
- 有：row＝最相關的資料庫編號；v＝依這題的問法寫好的答案（用題目的語言；數字、日期照資料庫，不可編造；Yes/No 題回答 Yes 或 No 開頭）。
- 資料庫的答案標「未定案」時，v 照寫，但 sure=false。
- 沒有或不確定：row=null，v=""。
只回 JSON：{"items":[{"k":"","row":null,"v":"","sure":true}]}
==== 問卷資料庫 ====
${lib}
==== 這次的題目 ====
${chunk.map(i => i.k + '｜' + (i.no || '') + ' ' + i.title + (i.detail ? '（' + i.detail + '）' : '')).join('\n')}`;
    (gemini_([{ text: prompt }]).items || []).forEach(x => { if (x && x.k) res[x.k] = x; });
  }
  return withLock_(() => {
    const cur = load_(p.id);
    cur.items.forEach(i => {
      const x = res[i.k]; if (!x) return;
      const row = x.row != null && rows[x.row] ? rows[x.row] : null;
      i.pre = x.v ? { v: String(x.v), notionId: row ? row.id : '', from: row ? row.q : '', old: row ? row.a : '', sure: x.sure !== false } : null;
      i.need = !x.v || x.sure === false;
    });
    cur.prefilled = now_();
    return { ok: true, survey: store_(cur) };
  });
}

// 第二階段（急件）：問卷資料庫沒有答案的題目，到整個 Notion（議事錄、工作進度…）找類似資料，只當參考、一定要確認
var NOTION_FAIL = 0;
// 同時讀很多個 Notion 網址（一次 8 個，被限流就再試一次）；失敗的回 null
function notionAll_(paths) {
  const out = new Array(paths.length).fill(null), hd = { Authorization: 'Bearer ' + prop_('NOTION_KEY'), 'Notion-Version': '2022-06-28' };
  for (let b = 0; b < paths.length; b += 3) {
    if (b) Utilities.sleep(350);
    let idx = paths.slice(b, b + 3).map((_, n) => b + n);
    for (let tr = 0; tr < 4 && idx.length; tr++) {
      if (tr) Utilities.sleep(1500 * tr);
      const rs = UrlFetchApp.fetchAll(idx.map(i => ({ url: 'https://api.notion.com/v1/' + paths[i], headers: hd, muteHttpExceptions: true })));
      const again = [];
      rs.forEach((r, n) => { const c = r.getResponseCode(); if (c < 300) { try { out[idx[n]] = JSON.parse(r.getContentText()); } catch (e) {} } else if (c === 429 || c >= 500) again.push(idx[n]); });
      idx = again;
    }
    NOTION_FAIL += idx.length;
  }
  return out;
}
// 一次讀多頁的文字：一層一層往下（最多 3 層），每層所有頁面一起讀，比一頁一頁讀快很多
function pagesText_(ids, budget, t0, limit) {
  const txt = {}; ids.forEach(id => txt[id] = '');
  let q = ids.map(id => ({ page: id, block: id }));
  for (let depth = 0; depth < 3 && q.length && Date.now() - t0 < limit; depth++) {
    q = q.filter(x => txt[x.page].length < budget).slice(0, 120);
    const rs = notionAll_(q.map(x => 'blocks/' + x.block + '/children?page_size=100'));
    const next = [];
    rs.forEach((r, n) => {
      if (!r) return; const pg = q[n].page;
      (r.results || []).forEach(b => {
        const v = b[b.type]; if (!v) return;
        const t = (v.rich_text || []).map(x => x.plain_text).join('') || (b.type === 'child_page' ? '▸' + v.title : '');
        if (t) txt[pg] += t + '\n';
        if (b.has_children && /toggle|heading|bulleted|numbered|callout|column|quote|to_do/.test(b.type)) next.push({ page: pg, block: b.id });
      });
    });
    q = next;
  }
  ids.forEach(id => txt[id] = txt[id].slice(0, budget));
  return txt;
}
function blockText_(id, budget) { return pagesText_([id], budget, Date.now(), 60000)[id]; }
function wide_(p) {
  const t0 = Date.now(), s = load_(p.id), db = prop_('NOTION_DB', DEFAULT_NOTION_DB).replace(/-/g, '');
  const todo = s.items.filter(i => !i.off && !(i.pre && i.pre.v)).slice(0, 60);
  if (!todo.length) return { ok: true, survey: s, n: 0, pages: 0 };
  // 1. 用題目的關鍵字搜尋 Notion（只看得到分享給這個整合的頁面）
  const pages = {}, qs = [];
  // 整句搜不到東西：先請 AI 把題目變成 2～6 字的短關鍵字（日文＋中文），再加上客戶名
  if (s.customer) qs.push(String(s.customer).trim());
  try {
    const kw = gemini_([{ text: `把下面問卷題目轉成在公司 Notion（會議紀錄、案件進度，日文中文混用）裡搜尋用的短關鍵字。每題 1～2 個，2～6 個字的名詞（例：労働災害、總工時、ISO、資本金、決算、保険、協力会社、安全教育），日文和中文都要。總共最多 40 個，不要重複。
只回 JSON：{"kw":["",""]}
${todo.map(i => '- ' + i.title + (i.zh ? '（' + i.zh + '）' : '')).join('\n')}` }]);
    (kw.kw || []).forEach(k => { k = String(k || '').trim(); if (k && k.length <= 12 && qs.indexOf(k) < 0) qs.push(k); });
  } catch (e) {}
  todo.forEach(i => { const q = String(i.zh || '').replace(/[（(].*?[)）]/g, '').replace(/[?？・、，,。]/g, ' ').trim().split(/\s+/)[0].slice(0, 6); if (q && qs.indexOf(q) < 0) qs.push(q); });
  // 搜尋也一起送（一次 8 個）
  const sq = qs.slice(0, 45), hd = { Authorization: 'Bearer ' + prop_('NOTION_KEY'), 'Notion-Version': '2022-06-28' };
  for (let b = 0; b < sq.length && Date.now() - t0 < 75000; b += 3) {
    const rs = UrlFetchApp.fetchAll(sq.slice(b, b + 3).map(q => ({ url: 'https://api.notion.com/v1/search', method: 'post', contentType: 'application/json', headers: hd, muteHttpExceptions: true,
      payload: JSON.stringify({ query: q, page_size: 5, filter: { property: 'object', value: 'page' } }) })));
    rs.forEach(r => {
      if (r.getResponseCode() >= 300) return;
      let j; try { j = JSON.parse(r.getContentText()); } catch (e) { return; }
      (j.results || []).forEach(r => {
        const par = r.parent && (r.parent.database_id || '').replace(/-/g, '');
        if (par === db) return;
        if (pages[r.id]) { pages[r.id].hit++; return; }
        const tp = Object.keys(r.properties || {}).map(k => r.properties[k]).find(x => x.type === 'title');
        const pt = Object.keys(r.properties || {}).map(k => { const v = txt_(r.properties[k]); return v && r.properties[k].type !== 'title' ? k + '：' + v : ''; }).filter(Boolean).join('\n');
        pages[r.id] = { id: r.id, t: tp ? txt_(tp) : '（無標題）', url: r.url, hit: 1, pt: pt };
      });
    });
    if (b + 3 < sq.length) Utilities.sleep(400);
  }
  // 2. 讀頁面內容（最多 25 頁，每頁 4,000 字）
  const list = Object.keys(pages).sort((a, b) => pages[b].hit - pages[a].hit).slice(0, 30).map(id => pages[id]);
  NOTION_FAIL = 0;
  let tx = {}; try { tx = pagesText_(list.map(pg => pg.id), 4000, t0, 200000); } catch (e) {}
  list.forEach(pg => pg.x = ((pg.pt ? pg.pt + '\n' : '') + (tx[pg.id] || '')).slice(0, 4500));
  const fail = NOTION_FAIL, empty = list.filter(pg => !pg.x).length;
  const corpus = list.filter(pg => pg.x).map((pg, n) => '#' + n + ' 【' + pg.t + '】\n' + pg.x).join('\n\n');
  if (!corpus) return { ok: true, survey: s, n: 0, pages: 0, q: qs.length, found: Object.keys(pages).length, fail: fail, empty: empty };
  const use = list.filter(pg => pg.x);
  // 3. AI 對題目找答案
  const res = {};
  for (let b = 0; b < todo.length; b += 30) {
    const chunk = todo.slice(b, b + 30);
    const prompt = `下面是公司 Notion 裡的頁面（會議紀錄、案件進度等，不是正式的問卷答案），以及客戶問卷中還沒有答案的題目。
請對每一題，找頁面裡能當作參考答案的資訊：
- 有直接答案：src＝頁面編號（#後的數字）；v＝依題目問法寫的參考答案（用題目的語言，寫出是哪個時間點的資訊）。
- 沒有直接答案，但頁面有相關的線索（人數、體制、做法、實績、正在準備中的事等）：也要給，v 開頭寫「（相關線索）」再寫內容，部門會自己判斷能不能用。
- 完全沒關係才 src=null，v=""。
- 不論哪種，數字和事實都要照頁面原文，不可編造。
只回 JSON：{"items":[{"k":"","src":null,"v":""}]}
==== Notion 頁面 ====
${corpus.slice(0, 100000)}
==== 題目 ====
${chunk.map(i => i.k + '｜' + (i.no || '') + ' ' + i.title + (i.zh ? '（' + i.zh + '）' : '')).join('\n')}`;
    try { (gemini_([{ text: prompt }]).items || []).forEach(x => { if (x && x.k && x.v) res[x.k] = x; }); } catch (e) { if (!Object.keys(res).length) throw e; }
  }
  return withLock_(() => {
    const cur = load_(p.id); let n = 0;
    cur.items.forEach(i => {
      const x = res[i.k]; if (!x || (i.pre && i.pre.v)) return;
      const pg = x.src != null ? use[Number(x.src)] : null;
      i.pre = { v: String(x.v), notionId: '', from: '📎 Notion 參考：' + (pg ? pg.t : ''), url: pg ? pg.url : '', old: '', sure: false, wide: true };
      i.need = true; n++;
    });
    cur.wided = now_();
    return { ok: true, survey: store_(cur), n: n, pages: use.length, q: qs.length, found: Object.keys(pages).length, fail: fail, empty: empty };
  });
}

/* ---------- AI：整理部門回覆 ---------- */
function normalize_(p) {
  const s = load_(p.id);
  const todo = s.items.filter(i => !i.off && i.reply && (!i.ai || p.force) && (!p.keys || p.keys.indexOf(i.k) >= 0));
  if (!todo.length) return { ok: true, survey: s, n: 0 };
  const res = {};
  for (let b = 0; b < todo.length; b += 30) {
    const chunk = todo.slice(b, b + 30);
    const prompt = `你是問卷回答的整理助手。各部門用中文或日文隨意回覆了客戶問卷的題目，請整理成可以直接填進客戶問卷的答案。
規則：
- v：最終答案，用「題目的語言」書寫，簡潔正式。數字題只寫數字＋單位；Yes/No 題以 Yes 或 No 開頭。
- 有「預設答案」時：部門的「修改點」要套用到預設答案上；修改點空白＝沿用預設答案。
- 不可編造部門沒寫的數字或事實。
- flag：用繁體中文寫需要負責人注意的地方（答非所問、前後矛盾、缺單位、需附文件、口語不確定等），沒有就空字串。
只回 JSON：{"items":[{"k":"","v":"","flag":""}]}
${chunk.map(i => JSON.stringify({ k: i.k, 題目: i.title, 說明: i.detail || '', 類型: i.type, 預設答案: i.pre && i.pre.v || '', 部門回答: i.reply.v, 修改點: i.reply.change, 備註: i.reply.note })).join('\n')}`;
    (gemini_([{ text: prompt }]).items || []).forEach(x => { if (x && x.k) res[x.k] = x; });
  }
  return withLock_(() => {
    const cur = load_(p.id); let n = 0;
    cur.items.forEach(i => { const x = res[i.k]; if (x && i.reply) { i.ai = { v: String(x.v || ''), flag: String(x.flag || ''), at: now_() }; n++; } });
    return { ok: true, survey: store_(cur), n: n };
  });
}

function fillFromDone_(p) {
  const s = load_(p.id);
  const list = (s.items || []).map(i => ({ k: i.k, no: i.no || '', title: String(i.title || '').slice(0, 200) }));
  const prompt = `下面「題目清單」是一份空白問卷的題目（每題有 k、題號 no、題目 title）。後面附的檔案是同一份問卷的『已填完版本』（可能是別的語言版本，例如日文、英文、中文）。
請依題號與題目意思，在已填完版本裡找出每一題公司填的答案。
規則：k 必須原封不動照抄清單裡的 k（不是題號），同時也回 no；v 是答案原文（不要翻譯、不要摘要）；conf 是 0～1 的把握度；找不到答案的題目不要列。
只回 JSON：{"answers":[{"k":"","no":"","v":"","conf":0.9}]}
題目清單：
` + JSON.stringify(list) + '\n---- 已填完版本 ----';
  const parts = [{ text: prompt }];
  if (p.b64) parts.push({ inline_data: { mime_type: p.mime || 'application/pdf', data: p.b64 } });
  else parts.push({ text: String(p.text || '').slice(0, 120000) });
  const j = gemini_(parts);
  return withLock_(() => {
    const cur = load_(p.id);
    const arr = Array.isArray(j) ? j : (j.answers || j.items || []), map = {}, byNo = {};
    const nk = x => String(x == null ? '' : x).replace(/^\s*no\.?\s*/i, '').replace(/[\s.．、。:：()（）]/g, '').toLowerCase();
    arr.forEach(a => { if (!a || a.v == null || String(a.v).trim() === '') return; if (a.k) map[String(a.k).trim()] = a; if (nk(a.no)) byNo[nk(a.no)] = byNo[nk(a.no)] || a; });
    let n = 0;
    cur.items.forEach(item => {
      const x = nk(item.no), hit = map[item.k], a = hit || (x ? byNo[x] : null);
      if (a) {
        const aConf = hit ? (Number(a.conf) || 0) : Math.min(Number(a.conf) || 0, 0.5);   // 只靠題號對上的，標紅字讓人確認
        const oldAi = item.ai;
        const oldV = oldAi && oldAi.v ? String(oldAi.v) : '';
        const newV = String(a.v);
        let v = newV;
        if (oldAi && oldAi.from === 'done' && oldV && oldV !== newV) {
          const prefix = '【' + p.name + '】' + newV;
          if (oldV.includes('【' + p.name + '】')) {
            v = oldV;
          } else if (oldV.includes('／')) {
            v = oldV + '／' + prefix;
          } else {
            const oldName = oldAi.name || '舊檔';
            v = '【' + oldName + '】' + oldV + '／' + prefix;
          }
        }
        const conf = oldAi && oldAi.from === 'done' && oldAi.conf != null ? Math.min(oldAi.conf, aConf) : aConf;
        item.ai = { v: v, conf: conf, from: 'done', name: p.name };
        n++;
      }
    });
    store_(cur);
    return { ok: true, n: n, total: cur.items.length, got: arr.length };
  });
}

// 題目一樣的列已經在 Notion（例如 Notion 預填前就寫過）：找出來改成「更新」，不要再新增一列
function findSame_(title) {
  const t = String(title || '').trim().slice(0, 1900); if (!t) return '';
  try {
    const r = notion_('databases/' + prop_('NOTION_DB', DEFAULT_NOTION_DB) + '/query', 'post', { page_size: 1, filter: { property: '題目', title: { equals: t } } });
    return r.results && r.results[0] ? r.results[0].id : '';
  } catch (e) { return ''; }
}
/* ---------- 確認 → 寫入 Notion ---------- */
function confirm_(p) {
  const s = load_(p.id), keys = p.keys || [], fin = p.finals || {}, done = [], errs = [], log = [];
  if (s.test) return { ok: false, error: '🧪 這是測試問卷，不會寫入 Notion' };
  const today = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  s.items.forEach(i => {
    if (keys.indexOf(i.k) < 0) return;
    const v = String(fin[i.k] != null ? fin[i.k] : (i.final || (i.ai && i.ai.v) || (i.pre && i.pre.v) || '')).trim();
    if (!v) { errs.push((i.no || i.title.slice(0, 10)) + '：沒有答案'); return; }
    try {
      const props = { '標準答案': { rich_text: rt_(v) }, '狀態': { select: { name: '已填未確認寄出' } }, '提交日': { date: { start: today } } };
      if (s.customer) props['來源客戶'] = { multi_select: [{ name: String(s.customer).slice(0, 90).replace(/,/g, ' ') }] };
      const memo = '[' + today + ' ' + (s.name || '') + '] ' + (i.reply && i.reply.by ? '回覆：' + i.reply.by : '');
      if (!(i.pre && i.pre.notionId)) { const same = findSame_(i.title); if (same) i.pre = Object.assign({}, i.pre || {}, { notionId: same }); }
      if (i.pre && i.pre.notionId) {
        const page = notion_('pages/' + i.pre.notionId, 'get');
        const oldA = txt_(page.properties['標準答案']), oldM = txt_(page.properties['備註']);
        log.push({ id: i.pre.notionId, k: i.k, title: i.title, old: { '標準答案': oldA, '備註': oldM, '狀態': txt_(page.properties['狀態']),
          '提交日': page.properties['提交日'] && page.properties['提交日'].date ? page.properties['提交日'].date.start : '',
          '來源客戶': (page.properties['來源客戶'] && page.properties['來源客戶'].multi_select || []).map(x => x.name) } });
        const cust = (page.properties['來源客戶'] && page.properties['來源客戶'].multi_select || []).map(x => ({ name: x.name }));
        if (s.customer && !cust.some(x => x.name === s.customer)) cust.push({ name: String(s.customer).slice(0, 90).replace(/,/g, ' ') });
        props['來源客戶'] = { multi_select: cust };
        props['備註'] = { rich_text: rt_((oldA && oldA !== v ? memo + ' 舊答案：' + oldA.slice(0, 500) + '\n' : '') + oldM) };
        notion_('pages/' + i.pre.notionId, 'patch', { properties: props });
      } else {
        props['題目'] = { title: rt_(i.title).slice(0, 1) };
        props['分類'] = { select: { name: DEPT_TO_NOTION[i.dept] || '手續・其他' } };
        props['來源檔案'] = { rich_text: rt_(i.src && i.src.file || '') };
        props['備註'] = { rich_text: rt_(memo + (i.zh ? ' 中文：' + i.zh : '')) };
        const pg = notion_('pages', 'post', { parent: { database_id: prop_('NOTION_DB', DEFAULT_NOTION_DB) }, properties: props });
        i.pre = Object.assign({}, i.pre || {}, { notionId: pg.id });
        log.push({ id: pg.id, k: i.k, title: i.title, created: true });
      }
      done.push({ k: i.k, v: v, notionId: i.pre.notionId });
    } catch (e) { errs.push((i.no || i.title.slice(0, 10)) + '：' + e.message); }
  });
  return withLock_(() => {
    const cur = load_(p.id), m = {}; done.forEach(d => m[d.k] = d);
    cur.items.forEach(i => { const d = m[i.k]; if (d) { i.final = d.v; i.notionDone = now_(); i.pre = Object.assign({}, i.pre || {}, { notionId: d.notionId }); } });
    if (log.length) cur.lastWrite = { at: now_(), list: log };
    return { ok: true, survey: store_(cur), n: done.length, errors: errs };
  });
}
// 寫入前對照：Notion 現在的答案 vs 要寫入的答案
function preview_(p) {
  const s = load_(p.id), keys = p.keys || [], fin = p.finals || {}, out = [];
  s.items.forEach(i => {
    if (keys.indexOf(i.k) < 0) return;
    const v = String(fin[i.k] != null ? fin[i.k] : '').trim();
    let oldA = '', nid = i.pre && i.pre.notionId || findSame_(i.title);
    if (nid) { try { oldA = txt_(notion_('pages/' + nid, 'get').properties['標準答案']); } catch (e) { oldA = i.pre && i.pre.old || ''; } }
    out.push({ k: i.k, no: i.no, title: i.title, isNew: !nid, oldA: oldA, v: v });
  });
  return { ok: true, list: out, test: !!s.test };
}
// 復原上次寫入：更新的改回舊值，新增的移到 Notion 垃圾桶
function undo_(p) {
  const s = load_(p.id), lw = s.lastWrite;
  if (!lw || !lw.list || !lw.list.length) return { ok: false, error: '沒有可以復原的寫入' };
  const errs = [], okK = [];
  lw.list.forEach(x => {
    try {
      if (x.created) notion_('pages/' + x.id, 'patch', { archived: true });
      else {
        const o = x.old, props = { '標準答案': { rich_text: rt_(o['標準答案']) }, '備註': { rich_text: rt_(o['備註']) },
          '來源客戶': { multi_select: (o['來源客戶'] || []).map(n => ({ name: n })) }, '提交日': { date: o['提交日'] ? { start: o['提交日'] } : null } };
        if (o['狀態']) props['狀態'] = { select: { name: o['狀態'] } };
        notion_('pages/' + x.id, 'patch', { properties: props });
      }
      okK.push(x.k);
    } catch (e) { errs.push(x.title.slice(0, 12) + '：' + e.message); }
  });
  return withLock_(() => {
    const cur = load_(p.id), lst = cur.lastWrite ? cur.lastWrite.list : [];
    cur.items.forEach(i => { if (okK.indexOf(i.k) >= 0) { i.notionDone = ''; const x = lst.find(y => y.k === i.k); if (x && x.created && i.pre) delete i.pre.notionId; } });
    cur.lastWrite = errs.length ? { at: lw.at, list: lst.filter(x => okK.indexOf(x.k) < 0) } : null;
    return { ok: true, survey: store_(cur), n: okK.length, errors: errs };
  });
}

/* ---------- Gemini（免費金鑰，型號自動換） ---------- */
function geminiKeys_() {
  const pr = PropertiesService.getScriptProperties().getProperties(), out = [];
  Object.keys(pr).filter(k => /GEMINI/i.test(k) && !/MODEL/i.test(k)).sort().forEach(k => {
    const raw = String(pr[k] || '').trim();
    const found = raw.match(/AIza[0-9A-Za-z_\-]{20,}/g) || raw.split(/[\s,;，、]+/).map(x => x.replace(/^["'「]+|["'」]+$/g, '')).filter(x => x.length >= 20);
    found.forEach(x => { if (out.indexOf(x) < 0) out.push(x); });
  });
  return out;
}
function listModels_(key) {
  const c = CacheService.getScriptCache(), hit = c.get('gm_models');
  if (hit) return JSON.parse(hit);
  const r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': key }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return [];
  const names = (JSON.parse(r.getContentText()).models || []).filter(m => (m.supportedGenerationMethods || []).indexOf('generateContent') >= 0)
    .map(m => m.name.replace('models/', '')).filter(n => /^gemini-[\d.]+-flash(-lite)?$/.test(n));
  const ver = n => parseFloat(n.split('-')[1]) || 0;
  names.sort((a, b) => (ver(b) - ver(a)) || (a.indexOf('lite') - b.indexOf('lite')));
  c.put('gm_models', JSON.stringify(names), 21600);
  return names;
}
function gemini_(parts) {
  const keys = geminiKeys_();
  if (!keys.length) throw new Error('還沒設定 GEMINI_API_KEY（指令碼屬性）');
  const body = { contents: [{ parts: parts }], generationConfig: { responseMimeType: 'application/json', temperature: 0 } };
  const cache = CacheService.getScriptCache(), until = Date.now() + 270000;
  let last = '';
  for (const key of keys) {
    const pool = [cache.get('gm_ok'), prop_('GEMINI_MODEL')].concat(listModels_(key)).filter((m, i, a) => m && a.indexOf(m) === i).slice(0, 5);
    for (const m of pool) {
      if (Date.now() > until) break;
      let r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + m + ':generateContent',
        { method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': key }, payload: JSON.stringify(body), muteHttpExceptions: true });
      let c = r.getResponseCode();
      if ((c === 429 || c === 503) && !/per ?day/i.test(r.getContentText()) && Date.now() + 20000 < until) {
        Utilities.sleep(15000);
        r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + m + ':generateContent',
          { method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': key }, payload: JSON.stringify(body), muteHttpExceptions: true });
        c = r.getResponseCode();
      }
      if (c === 200) {
        cache.put('gm_ok', m, 21600);
        const j = JSON.parse(r.getContentText());
        const t = (((j.candidates || [])[0] || {}).content || { parts: [{ text: '{}' }] }).parts.map(x => x.text || '').join('');
        try { return JSON.parse(t); } catch (e) { const mm = t.match(/\{[\s\S]*\}/); if (mm) return JSON.parse(mm[0]); throw new Error('AI 回傳格式不對'); }
      }
      last = m + ' ' + c + '：' + r.getContentText().slice(0, 150);
      if (c === 400 || c === 403) break;
    }
  }
  throw new Error('AI 暫時不能用（' + last + '）。免費額度用完時，台灣時間下午 4 點重置');
}
