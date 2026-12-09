# AI 交接說明（survey-hub）

> 給任何接手的 AI 或人類：先讀這份，再動手。最後更新：2026-12-09。

## 這是什麼
問卷工具（客戶問卷 → 分部門 → Notion 預填 → 回填；GitHub Pages＋GAS）

## 結構與狀態
- 網頁在 `docs/`（Pages，版號 `docs/version.json`，GAS 網址 `docs/config.json`）；伺服器程式 `src/Code.gs` 由 GAS Loader 載入（約 5 分鐘生效）。
- GAS 指令碼屬性：`ADMIN_KEY`、`GEMINI_API_KEY`、`NOTION_KEY`，選填 `NOTION_DB`。架構表見 README。

## 這個 repo 的注意事項
- 一個事實只放一個地方：問卷資料庫在 Notion。客戶資料不進 repo。

## 共用規則（Claude／Gemini／ChatGPT 都一樣）
- 只改這次任務需要的地方，不要重排或重新格式化沒動到的程式碼；輸出太長會被截斷，只給「改動的函式或區塊」，不要整份重寫。
- 不寫死人名（用角色或工作類別）、公司內部資料、客戶資料或金鑰。金鑰放 GAS「指令碼屬性」，不進 repo。
- 程式放 GitHub，GAS 只貼 Loader，改 GitHub 就生效；不要叫使用者「下載後覆蓋」。
- 改了畫面或行為：版本號加一，畫面要顯示版本並有「更新版本」按鈕。
- 手機優先（iPhone）：`viewport-fit=cover`、`env(safe-area-inset-*)`、按鈕至少 44px、不要橫向溢出。
- 不改 `.github/` 底下的檔案。
- 一般變更不自動發布：回報改了什麼，等專案擁有者說「發」才發。壞掉到無法使用才例外。
- 協作流程：專案擁有者或 Claude 寫 Issue →（程式類）Gemini 以 `/gemini` 實作 → 開 PR → Claude 審查 → 專案擁有者合併。
- PR 說明要有三行白話：改了什麼／可能影響什麼／怎麼確認沒壞。
- 語言：對話與說明用繁體中文。
- 要交接給別人時，這份文件就是起點；改了架構或狀態，順手更新本檔。

## 其他規則檔
- `GEMINI.md`（若存在）：給 Gemini 的精簡版規則，內容與本檔一致；衝突時以本檔為準。

