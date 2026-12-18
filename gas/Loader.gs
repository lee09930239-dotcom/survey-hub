/**
 * 問卷工具・載入器（只貼這一次，之後不用再改、不用再部署）
 * 真正的程式放在 GitHub：survey-hub/src/Code.gs，GitHub 更新後最慢 5 分鐘自動換新版。
 * 想馬上換新版：在編輯器選 refreshCode → 執行。
 * 新版出問題想退回：指令碼屬性加 CODE_REF＝舊版 commit 代號，再執行 refreshCode；刪掉 CODE_REF 就回到最新版。
 * 指令碼屬性：ADMIN_KEY（自己訂的後台密碼）、GEMINI_API_KEY、NOTION_KEY
 */
const GH = { repo: 'lee09930239-dotcom/survey-hub', path: 'src/Code.gs', ttl: 300 };
let APP_ = null;
var LOADER_V = 2;   // 2：支援背景讀取（workAll）

function doPost(e) { return app_().doPost(e); }
function doGet() {
  return HtmlService.createHtmlOutput('<meta name="viewport" content="width=device-width,initial-scale=1"><p style="font:16px sans-serif;padding:20px">問卷工具：<a href="https://lee09930239-dotcom.github.io/survey-hub/" target="_top">https://lee09930239-dotcom.github.io/survey-hub/</a></p>');
}
function setup() { return app_().setup(); }
function workAll() { return app_().workAll(); }   // 背景讀取用，自動執行
function refreshCode() { CacheService.getScriptCache().remove('SRC'); APP_ = null; app_(); console.log('OK：已重新從 GitHub 讀取程式，版本 ' + APP_.ver); }

// 不會被執行：讓 Google 一次給齊 GitHub 上程式要用的權限
function permissions_() {
  DriveApp.getRootFolder(); DriveApp.createFolder(''); UrlFetchApp.fetch(''); LockService.getScriptLock(); CacheService.getScriptCache();
  ContentService.createTextOutput(''); Utilities.getUuid(); ScriptApp.getProjectTriggers();
}

function app_() {
  if (!APP_) APP_ = new Function(src_() + '\n;return { doPost: doPost, setup: setup, workAll: workAll, ver: SERVER_VER };')();
  return APP_;
}
function src_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('SRC');
  if (hit) return hit;
  const ref = PropertiesService.getScriptProperties().getProperty('CODE_REF') || 'main';
  let s = '';
  try {
    const r = UrlFetchApp.fetch('https://raw.githubusercontent.com/' + GH.repo + '/' + ref + '/' + GH.path + '?t=' + Date.now(), { muteHttpExceptions: true });
    if (r.getResponseCode() === 200) s = r.getContentText('UTF-8');
  } catch (e) {}
  if (s && s.indexOf('SERVER_VER') >= 0) {
    if (s.length < 95000) cache.put('SRC', s, GH.ttl);
    // 雲端硬碟備份：內容有變才更新（原本每 5 分鐘都讀一次雲端硬碟，慢）
    const props = PropertiesService.getScriptProperties(), h = String(s.length) + s.slice(-40);
    if (props.getProperty('SRC_BAK_HASH') !== h) {
      try { backupFile_().setContent(s); props.setProperty('SRC_BAK_HASH', h); } catch (e) { console.warn('backup ' + e); }
    }
    return s;
  }
  const bak = backupFile_();
  s = bak.getBlob().getDataAsString('UTF-8');   // GitHub 連不到時用上一次的版本
  if (!s) throw new Error('GitHub 讀不到程式，也沒有備份');
  return s;
}
function backupFile_() {
  const name = '問卷工具_程式備份(勿刪).js';
  const it = DriveApp.getFilesByName(name);
  return it.hasNext() ? it.next() : DriveApp.createFile(name, '', MimeType.PLAIN_TEXT);
}
