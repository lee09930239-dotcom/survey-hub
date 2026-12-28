> **⚠ 2026-12-28 起停用，改用 AI 照規則做。資料沒有刪，預定保留到 2027-02-04 再決定要不要刪。需要的人請聯絡營業部。**
>
> 恢復方法：還原停用的那個 commit（`git revert`），或把網頁檔換回停用前的版本 `1217b47`（docs/index.html、docs/f.html）。`src/Code.gs` 的 `STOPPED` 也要改回 `false`，約 5 分鐘後生效。

# survey-hub 問卷工具

客戶寄來的資格審查／調查問卷（PDF・Word・Excel，可整包 zip）丟進後台 → AI 列出每一項並分到部門 → 用 Notion「問卷資料庫」預填 → 各部門用連結填寫（免登入）→ AI 整理回覆 → 負責人確認後寫回 Notion → 填回客戶的 Excel／Word。

- 後台：https://lee09930239-dotcom.github.io/survey-hub/ （可加到手機／電腦主畫面）
- 部門填寫頁：`f.html?s=問卷&d=部門&t=金鑰`（後台「發連結」產生）

## 架構（一個事實只放一個地方）

| 東西 | 放哪裡 | 誰可以改 |
|---|---|---|
| 程式（網頁） | 這個 repo 的 `docs/`（GitHub Pages） | 改 GitHub 就生效 |
| 程式（伺服器） | 這個 repo 的 `src/Code.gs`，由 GAS 的 Loader 自動載入（5 分鐘內生效） | 改 GitHub 就生效 |
| GAS 網址 | `docs/config.json` | 換 GAS 時改這一行 |
| 金鑰 | GAS「指令碼屬性」：`ADMIN_KEY`（後台密碼）、`GEMINI_API_KEY`、`NOTION_KEY`，選填 `NOTION_DB` | GAS 擁有者 |
| 問卷與回覆 | GAS 擁有者 Google Drive 的「問卷工具資料」資料夾（每份問卷一個 JSON＋客戶原檔） | GAS 擁有者 |
| 標準答案 | Notion「問卷資料庫」 | Notion |

repo 是公開的，**只放程式**，不放任何客戶資料或金鑰。

## 第一次設定

1. 到 https://script.google.com 新增專案，名稱「問卷工具」，把 `gas/Loader.gs` 整個貼上。
2. 專案設定 → 指令碼屬性：`ADMIN_KEY`（自己訂）、`GEMINI_API_KEY`、`NOTION_KEY`。
3. 選函式 `setup` → 執行 → 同意權限（會在 Drive 建「問卷工具資料」資料夾）。
4. 部署 → 新增部署作業 → 網頁應用程式：執行身分「我」、存取權「所有人」→ 複製 `/exec` 網址，填進 `docs/config.json`。
5. 打開後台 → 設定 → 填密碼 →「測試連線」，Gemini 和 Notion 都顯示正常就完成。

Notion 的金鑰必須能讀寫「問卷資料庫」：在該頁右上「⋯ → 連線」加上那個整合。

## 交接給別人／搬到公司帳號

1. 新負責人在自己的（或公司的）Google 帳號照「第一次設定」做一次，得到新的 `/exec` 網址。
2. 舊的「問卷工具資料」資料夾在 Drive 裡「共用 → 轉移擁有權」給新負責人，再把新 GAS 的指令碼屬性 `DATA_FOLDER` 設成那個資料夾的 ID（網址最後一段）。
3. 改 `docs/config.json` 的 `gas`。
4. Notion 整合金鑰、Gemini 金鑰換成新負責人自己的。
5. GitHub repo：Settings → Transfer ownership（可轉到公司的 GitHub Organization；Pages 網址會跟著變）。

## 版本

畫面右上角顯示「網頁／伺服器」版本，按「更新版本」會清快取重新載入。改版時同步更新 `docs/version.json`、`index.html`／`f.html` 的 `WEB_VER`、`src/Code.gs` 的 `SERVER_VER`。

## 限制（v0.2）

- PDF 只用來讀需求，還不能把答案填回 PDF。
- 舊版 .doc 讀不了，請另存成 .docx；.xls 讀得到題目，但填回要用 .xlsx。
- AI 用免費的 Gemini 金鑰：免費版送出的內容可能被 Google 用來改善模型，正式使用前建議改付費金鑰。

## 讓 Gemini 改程式

1. 開一個 Issue，寫清楚要改什麼（哪個檔案、哪個函式、要變成怎樣）。
2. 在 Issue 留言 `/gemini`。
3. 幾分鐘後 Issue 會出現 PR 連結；請 Claude 審查，沒問題再合併。
