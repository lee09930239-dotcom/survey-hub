# 給 Gemini 的規則（survey-hub）

- 只改這次任務需要的地方，不要重排、重新格式化沒動到的程式碼。
- 一次只改指定的函式或區塊；不要整份檔案重寫（輸出太長會被截斷，檔案會壞掉）。
- 不要寫死任何人名、公司內部資料或金鑰。金鑰一律放 GAS「指令碼屬性」（PropertiesService）。
- 網頁在 `docs/`（GitHub Pages），伺服器程式在 `src/Code.gs`（GAS Loader 自動載入）。
- 改了網頁或 GAS 行為時，把 `docs/version.json` 的版本號加一（例：0.3.4 → 0.3.5）。
- 不要執行 git 指令（commit / push / branch 由流程自動處理）。不要改 `.github/` 底下的檔案。
- 改完用一兩句繁體中文說明改了什麼。
