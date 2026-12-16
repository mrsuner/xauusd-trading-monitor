# public-web 功能需求

## 1. 服務定位

`public-web` 是部署在 Cloudflare Pages 的公共網站前端，用於展示 `public-api` 提供的 public-safe event stream 與 raw source feed。

它不同於 HomeLab `dashboard-web`：

- `dashboard-web` 是私人工作台，包含 debug、processing、source management、AI usage。
- `public-web` 是公開資訊頁，只展示去敏後事件。

## 2. 目標

- 提供 public timeline。
- 提供 event detail page。
- 提供 public-safe raw source feed。
- 支援 severity、tag、category、confirmation state filter。
- 顯示 source attribution 與 source links。
- mobile-first。
- 不暴露內部資料。
- 可由 Cloudflare Pages 對外提供，目標網域為 `news.thetickbase.com`。

## 3. 非目標

V1 不包含：

- 登入、多租戶、付費訂閱。
- source 管理。
- processing / AI usage / alert delivery debug。
- 未清洗 raw item、private metadata、prompt 或 AI raw response 閱讀。
- 交易建議或下單功能。
- 即時 WebSocket。
- 複雜 chart 或行情疊加。

## 4. 技術棧

| 類別 | 選型 | 說明 |
| --- | --- | --- |
| Runtime | Node.js 22+ | 與現有 frontend 對齊 |
| Framework | React Router V7 | public routes |
| Data fetching | TanStack Query | API cache / polling |
| Styling | TailwindCSS V4 | utility-first styling |
| Component layer | DaisyUI V5 | badge、card、dropdown、pagination |
| Language | TypeScript | API response typing |
| Build tool | Vite | app build |
| Deployment | Cloudflare Pages | V1 不使用 Docker / VPS Compose 部署 frontend |

參考站點 `/Users/lukesun/Projects/ongoing/tickbase/apps/website` 目前使用 Astro 6 + TailwindCSS V4 + DaisyUI V5。`public-web` 可維持本專案既定的 React Router V7 技術棧，但應移植 TickBase website 的 design tokens、layout rhythm 與品牌語氣。若後續更重視 SEO / static rendering，也可重新評估是否改用 Astro；V1 先不因 UI 對齊而改變技術棧。

## 5. API 依賴

`public-web` 只呼叫 `public-api`：

```text
GET /health
GET /events
GET /events/{public_event_id}
GET /tags
GET /categories
GET /stats/overview
GET /raw-items
GET /raw-items/{public_raw_item_id}
```

不得呼叫 HomeLab `dashboard-api`，不得直接連 PostgreSQL。

## 6. 頁面範圍

### 6.1 Public Timeline

路由：

```text
/
/events
```

主要內容：

- event card list。
- severity badge。
- confirmation state badge。
- event time。
- public title。
- public summary。
- source links。
- topic tags。
- category。
- pagination 或 load more。

Filters：

```text
severity
confirmation_state
tag
category
q
from
to
```

UI 原則：

- card list，不使用 dense debug table。
- 中文優先，英文 fallback。
- 來源連結清晰，但不堆疊過多 metadata。
- relevance score 可轉為 band，例如 `High` / `Watch`，避免讓 public user 過度解讀精確數字。

### 6.2 Event Detail

路由：

```text
/events/:eventId
```

主要內容：

- public title。
- public summary。
- severity。
- confirmation state。
- event time。
- source links。
- topic tags。
- category。
- mentioned actors。
- route metadata 的 public-safe subset。
- supporting raw items。

後續可加入：

- public claim group。
- related events。
- timeline around event。

### 6.3 Tag Page

路由：

```text
/tags/:tag
```

用途：

- 展示單一 topic tag 的事件流。
- 例如 `iran`、`trump`、`fed`、`xauusd`。

### 6.4 Raw Source Feed

路由：

```text
/raw
/raw/:rawItemId
```

主要內容：

- raw item card list。
- source type / source name。
- cleaned original content。
- localized summary。
- full translation。
- topic tags、category、mentioned actors。
- relevance band。
- event detail linked supporting raw items。

Public raw feed 僅展示 `public_raw_item.v1` 的 public-safe 欄位；不得展示 `text_raw`、`raw_json`、private chat metadata、prompt、AI raw response 或 token usage。

### 6.5 About Page

路由：

```text
/about
```

內容：

- 系統定位。
- 資料來源說明。
- 事件分級說明。
- 確認狀態說明。
- 免責聲明。
- 不提供交易建議。

## 7. Content Policy

Public Web 應避免：

- 「買入」、「賣出」、「做多」、「做空」等交易指令語句。
- 未標記的傳聞。
- 大段原文引用。
- 任何內部 ID 或 private delivery 狀態。

未確認事件應清楚標示：

```text
unconfirmed
partially confirmed
confirmed
contradicted
```

## 8. Design Direction

公共網站應是資訊平台，不是內部工具。

建議風格：

- 清晰、克制、資訊密度適中。
- 首屏直接展示事件流，不做 marketing hero。
- 不使用過重的裝飾圖形。
- mobile card 先行。
- desktop 使用 constrained content width。
- 重要事件使用 severity badge，而不是誇張視覺警報。

### 8.1 TickBase 品牌對齊

`news.thetickbase.com` 應看起來像 TickBase ecosystem 的一部分，而不是獨立產品。參考來源：

```text
/Users/lukesun/Projects/ongoing/tickbase/apps/website
```

可直接沿用的設計方向：

- Theme：DaisyUI custom themes `tickbase-dark` / `tickbase-light`。
- Dark default：near-black page background + gold primary。
- Brand colors：
  - dark `base-100 #0a0a0b`
  - dark `base-200 #141416`
  - dark `base-300 #1f1f23`
  - dark `base-content #fafaf9`
  - dark `primary #f5b301`
  - light `primary #c08a00`
  - success green for positive / fresh status
  - error red for negative / stale status
- Font：
  - sans：`Inter`
  - mono：`JetBrains Mono`
- Global texture：
  - subtle `bg-grid`
  - optional low-intensity `bg-gold-glow`
- Radius：
  - `rounded-field` about `0.5rem`
  - `rounded-box` about `0.75rem`
- Layout：
  - sticky top nav
  - `bg-base-100/80 backdrop-blur-md`
  - `border-base-300/60`
  - content max width `max-w-7xl`
  - horizontal padding `px-4 sm:px-6 lg:px-8`

不建議直接複製的部分：

- TickBase marketing homepage 的 large hero / pricing / API-key CTA。
- Dashboard-style dense tables。
- 任何「Get API key」或 billing 相關 CTA。

Public news site 的 first viewport 應直接展示事件流：

```text
sticky TickBase-style nav
  ↓
compact product header: TickBase News / Event Radar
  ↓
live public event feed
```

### 8.2 Navigation

Nav 應借鑑 TickBase website：

- 左側使用 TickBase wordmark 或 `TickBase News` variant。
- 桌面 nav 使用小字重、低對比連結。
- 手機使用 dropdown menu。
- 保留 theme toggle，localStorage key 可使用 `tickbase-theme`，與主站體驗一致。

建議 nav links：

```text
Latest
High Impact
Tags
About
Status
```

若需要回主站：

```text
TickBase → https://thetickbase.com
```

避免把 `news.thetickbase.com` 設計成產品轉換頁；它的任務是資訊可信度與可讀性。

### 8.3 Event Card Pattern

Event cards 應沿用 TickBase 的克制卡片語言：

```text
rounded-box border border-base-300 bg-base-200/40
hover:border-primary/40
```

Card 內容建議：

- top row：severity badge、confirmation state、event time。
- title：`text-lg font-semibold`，中文優先。
- summary：`text-sm text-base-content/70`。
- source links：小字、低對比、hover primary。
- tags：`font-mono text-xs` 或 DaisyUI badge。
- relevance：不要直接強調精確分數，可顯示 `High` / `Watch` / `Info`。

Severity visual mapping：

```text
S: primary / warning emphasis
A: primary outline
B: base-content/60 watch badge
C: muted info only
```

Confirmation state visual mapping：

```text
confirmed: success
partially_confirmed: warning
unconfirmed: neutral / base-content/50
contradicted: error
```

### 8.4 Page Structure

Public timeline page：

```text
Navbar
  compact header band with bg-grid
  filter toolbar
  event card list
  pagination / load more
Footer
```

Event detail page：

```text
Navbar
  event title + metadata
  summary panel
  source attribution list
  tags / actors
  related public events, optional
Footer
```

About page 應以 TickBase legal/docs pages 的排版語氣呈現：

- narrow readable content width。
- clear headings。
- muted explanatory copy。
- 明確寫出不是交易建議。

### 8.5 Implementation Notes

可以從 TickBase website 移植的檔案概念：

- `src/styles/global.css` 中的 DaisyUI theme tokens。
- `Layout` 的 metadata / OG pattern。
- `Navbar` 的 sticky / backdrop blur pattern。
- `Footer` 的 multi-column structure。
- `Logo` 的 wordmark / gold tick glyph 概念。
- `ThemeToggle` 的 light/dark persistence pattern。

實作時不要直接依賴另一個 repo 的 runtime path；應把需要的 token 與 component pattern 複製到本專案 `apps/public-web`，並保留來源說明。

## 9. 設定

```text
PUBLIC_API_BASE_URL=https://api.example.com
PUBLIC_WEB_DEFAULT_LOCALE=zh
PUBLIC_WEB_REFRESH_SECONDS=60
PUBLIC_WEB_SITE_NAME=XAUUSD Event Radar
PUBLIC_WEB_CANONICAL_URL=https://news.thetickbase.com
PUBLIC_GA_MEASUREMENT_ID=          # empty = analytics disabled; set a GA4 G-... id to enable
```

`PUBLIC_GA_MEASUREMENT_ID` is read at runtime from `public/env.js`. It has no
hardcoded fallback, so an unset or invalid value keeps analytics off even after
opt-in.

V1 部署方式：

```text
Cloudflare Pages public-web
  ↓ HTTPS
VPS public-api
```

`public-web` 不與 `public-api` 位於同一 Docker network，因此不要依賴 Compose service name。前端應透過公開 API base URL 呼叫 VPS `public-api`。

## 10. SEO 與分享

V1 可先支援基本 metadata：

- page title。
- description。
- Open Graph title / description。
- canonical URL。

後續若需要更好的分享卡片，可以加入 SSR / prerender，但 V1 不強制。

## 11. 測試策略

Unit tests：

- API client。
- formatter fallback。
- filter state。
- event card rendering。

Browser tests：

- mobile timeline。
- desktop timeline。
- event detail。
- filter behavior。
- empty state。
- API error state。

## 12. 驗收標準

- public-web 可只透過 public-api 展示事件列表、raw feed 與詳情頁。
- mobile 與 desktop layout 不重疊、不溢出。
- 不顯示未清洗 raw item、prompt、AI usage、private alert、Telegram session 或 HomeLab URL。
- source links 可點擊。
- filters 可用。
- About page 清楚說明非交易建議。

## 13. V1 實作狀態

目前第一版已建立於：

```text
apps/public-web
```

已完成：

- React Router V7 app shell。
- TanStack Query API client。
- TailwindCSS V4 + DaisyUI V5 `tickbase-dark` / `tickbase-light` theme。
- TickBase-style sticky nav、theme toggle、footer。
- Public timeline card list。
- Event detail page。
- Raw source feed page。
- Raw source detail page。
- Event detail supporting raw items。
- Tag page。
- About page。
- Status page。
- severity、confirmation、category、tag、search filters。
- API unavailable / empty / loading state。
- local demo data mode，方便在 public-api 尚未部署或無資料時檢查 UI。

尚未完成：

- Cloudflare Pages project setup。
- production `PUBLIC_API_BASE_URL` 設定。
- browser e2e tests。
- public claim group。
- related events。
- SEO / OG dynamic event detail metadata。

### 13.1 Local Development

使用 demo data 檢查 UI：

```text
cd apps/public-web
VITE_PUBLIC_WEB_DEMO=true npm run dev
```

使用本機 public-api proxy：

```text
cd apps/public-web
VITE_PUBLIC_API_PROXY_TARGET=http://localhost:8080 npm run dev
```

使用遠端 public-api：

```text
cd apps/public-web
VITE_PUBLIC_API_BASE_URL=https://news-api.thetickbase.com npm run dev
```

### 13.2 Cloudflare Pages

2026-12-15 起，`tickbase-news` 正式環境改由本機建置直傳。Git 預覽保留。發布前記錄目前正式部署 ID，核對網域、分支與正式版公開變數。從乾淨的儲存庫根目錄執行。

```sh
cd apps/public-web
npm ci
npm run build
# Preserve live runtime settings and apply the reviewed measurement ID before upload.
wrangler pages deploy dist --project-name tickbase-news --branch main --commit-hash "$(git rev-parse HEAD)"
```

建置前明確傳入正式 `VITE_PUBLIC_API_BASE_URL`、語系與支援連結設定。上傳前將現行公開設定合併至 `dist/env.js`，只更新 `PUBLIC_GA_MEASUREMENT_ID`。空字串也會覆蓋建置值，請保留訂閱與通行金鑰開關。不可將本機測試設定上傳。讀回正式部署成功狀態，驗證新聞頁及同意、撤回流程。失敗時回復該專案先前部署並重驗。

`PUBLIC_NEWS_SUBSCRIPTION_ENABLED` 控制所有個人訂閱與付費功能入口（`News Pro`/`FREE` 標記、`/digests`、`/notifications`、`Account & subscription`、Web Push 自動註冊、`/app` 的每日摘要區塊）。只有 `true` 或 `"true"`（去空白、不分大小寫）會啟用，未設定即關閉；關閉時上述路由改導向 `/<lang>/events`。旗標在 render 時讀取，改 `env.js` 不需重建 bundle。免費功能（`/sign-in`、`/register`、`/reading-preferences`、公開內容）不受影響。

`PUBLIC_NEWS_PASSKEY_SIGN_IN_ENABLED` 控制 `/<lang>/sign-in` 的網頁通行金鑰登入按鈕，預設關閉，只有 `true` 或 `"true"` 會啟用；旗標在 render 時讀取，改 `env.js` 不需重建 bundle。關閉時不影響匿名閱讀、帳密登入、註冊、閱讀偏好、Dashboard 或既有 `/me/news` 權限判斷。

## 14. 依賴安全：Firebase 傳遞 gRPC 告警

`npm audit` 曾對 `firebase` 回報 4 個 high，來源是 `firebase → @firebase/firestore → @grpc/grpc-js@1.9.16`。兩個 advisory（`GHSA-m9gg-hp2v-232j` / CVE-2026-101916、`GHSA-f596-whhp-79r4` / CVE-2026-101915）的觸發條件都要求**以 grpc-js 執行 server** 並使用 `getAuthContext` 或讓 method handler 拋錯；本專案沒有這種用法，瀏覽器 bundle 內也不含 grpc、webchannel 或 proto-loader（`dist` 只殘留 `@firebase/app` 的套件名稱常數字串）。

採用「依賴最小化」而非 override 或例外：`apps/public-web` 直接依賴 `@firebase/app` 與 `@firebase/messaging`，不再安裝 `firebase` meta-package。刪除 meta-package 後 `@firebase/firestore`、`firestore-compat` 與整個 grpc 子樹都不再進樹，`npm audit` 為 0；這不是覆寫版本，所以沒有偏離上游宣告範圍。

- `firebase/messaging` 的入口只是 `export * from '@firebase/messaging'`，`firebase/app` 同理，因此行為不變；鎖定的 `0.16.2` / `0.13.3` 正是 `firebase@12.19.0` 原本解析到的版本。
- `@firebase/messaging` 匯入時會自行註冊 component（`registerMessagingInWindow`），不需要額外初始化呼叫。
- 這兩個版本刻意精確鎖定（不加 `^`），因為要與 `public/firebase-messaging-sw.js` 的 CDN compat 版本（目前 `12.19.0`）保持同世代。

維護規則：

- 升級 Firebase 相關套件時，同步升級 `public/firebase-messaging-sw.js` 的 CDN 版本，並重跑 `npm audit` 與 `npm test`、`npm run build`、`npx playwright test`。
- 若未來需要 Firestore、Auth 或 Analytics，`firebase` meta-package 會重新變成必要依賴；屆時先確認 `@grpc/grpc-js` 是否已離開受影響範圍（目前最新 `@firebase/firestore` 4.20.0 仍釘 `~1.9.0`），再決定升級、override 或撰寫有範圍的例外。
- 追蹤上游：firebase/firebase-js-sdk#10400（Firestore 的 grpc-js pin）。

## 15. GA4 追蹤與同意（news.thetickbase.com）

GA4 資源 `543052081`、Web 串流 `15142722037`。前端只在使用者明確同意後載入 `gtag.js`；未同意、拒絕或撤回時不得向 Google 發出請求。正式的 `PUBLIC_GA_MEASUREMENT_ID` 由 `public/env.js` 提供，未設定或格式無效即停用。

### 15.1 同意模型

- 預設關閉。Footer 的「Analytics preferences」提供 Allow analytics / Keep analytics off / Withdraw consent，四語系文案在 `src/i18n/locales/`。
- 同意記錄存於 `localStorage` 的 `tickbase-news-analytics-consent`，版本化並在 180 天後失效；失效或格式錯誤時視為未同意，不會自動恢復。拒絕會持續保存。
- 只允許正式主機 `news.thetickbase.com`，且只允許 Vite production build；以 `__TICKBASE_PRODUCTION_BUILD__` 判定，`NODE_ENV=production` 的 dev server 仍停用。`localhost`、`127.0.0.1`、子網域或偽造後綴同樣不會載入追蹤。沒有 dev hostname 例外。
- 撤回時先在 `window["ga-disable-<id>"]` 設為 `true`，再送 `consent update denied`；其他已開啟分頁透過 `storage` 事件同步停用，偏好畫面也會同步。同意到期時，已開啟分頁由計時器停用並恢復可重新同意的狀態。私有頁面（登入、註冊、通知、摘要、閱讀偏好）不載入也不送出事件。

### 15.2 事件規格

| 事件 | 時機 | 參數 |
| --- | --- | --- |
| `page_view` | 每次正式路由（canonical route）變更一次；同路由的查詢字串變更與返回不重複 | 固定路由範本、固定頁面標題、站台根網址的 `page_referrer` |
| `cta_click` | 點擊外部來源、TickBase 主站或內容政策 | `product=tickbase_news`；`action=open_source|visit_tickbase`；固定 `placement`（含 footer 的兩種意圖）；目前 `language` |

路由範本只保留 `/:lang/events`、`/:lang/events/:eventId`、`/:lang/raw`、`/:lang/raw/:rawItemId`、`/:lang/tags/:tag`、`/:lang/topics`、`/:lang/about`、`/:lang/app`、`/:lang/status`、`/:lang/support`。事件參數不包含原始網址、查詢字串、來源名稱、文章標題／內容、event id、raw item id、帳戶資料或任何 PII。

`page_location` 一律使用 `https://news.thetickbase.com` 加上固定範本；`page_title` 使用固定英文標籤（例如 `Event detail · TickBase News`），不讀取 DOM 或文章標題。`page_referrer` 固定為站台根網址。

`return_reader`（七天內跨日再讀比例）由 GA4 報表以 `page_view` 的讀者／工作階段推算，不新增同名事件或識別碼。

### 15.3 GA4 設定前置條件

- 串流 `15142722037` 的 **Enhanced Measurement 必須關閉**，避免自動 page_view、scroll、outbound click 繞過同意與去識別化規格。
- 關閉 Google signals 與廣告個人化（前端 config 亦傳送 `allow_google_signals: false`、`allow_ad_personalization_signals: false`）。
- 上線前先發布對應的隱私告知與同意文案；未完成告知前保持 `PUBLIC_GA_MEASUREMENT_ID` 空白。
- 事件只代表頁面瀏覽與固定 CTA 點擊，不可由登入、點擊或前端訊號推論 `sign_up`、`purchase` 或讀者身分。

### 15.4 驗收指令

```bash
cd apps/public-web
npm run typecheck
npx vitest run src/tests/analytics.test.ts
npm run build
npm run test:e2e:analytics
```

`test:e2e:analytics` 以 29170 埠啟動 production `dist`，透過 `--host-resolver-rules` 將 `news.thetickbase.com` 指向本機，並攔截所有 Google 請求；不需要真實 GA 憑證。它驗證預設關閉、拒絕、同意後單次 `page_view`、詳情頁範本去識別化、固定 `cta_click`、撤回、跨分頁撤回、大小寫路由與非正式主機。既有 journey 測試仍需 `E2E_BASE_URL`：

```bash
cd apps/public-web
E2E_BASE_URL=http://127.0.0.1:29171 npx playwright test e2e/events.spec.ts
```

## 16. llms.txt

`apps/public-web/public/llms.txt` is the source for `https://news.thetickbase.com/llms.txt`. It describes the actual public content scope (event feed, event detail, raw source feed, topics, status, support, mobile app landing page) and the account/subscription entry points that exist in the app, including their feature-flag and subscription requirements. Do not list routes or capabilities that are not implemented. Dynamic routes (`/en/events/{eventId}`, `/en/raw/{rawItemId}`, `/en/tags/{tag}`, `/en/digests/{digestId}`) are documented as inline route templates with instructions for obtaining the real ID or tag from list pages, not as clickable placeholder URLs.

Vite copies `public/llms.txt` into `dist/llms.txt`. `scripts/render-public-heads.mjs` (postbuild) fails the build if `dist/llms.txt` differs from `public/llms.txt`. `src/tests/llms-txt.test.ts` checks every TickBase News link against the route table in `src/routes.tsx` and verifies the required entry points are present.

```bash
cd apps/public-web
npm test
npm run build
cmp public/llms.txt dist/llms.txt
```

## 17. Web Passkey 登入（TickBase Account）

News 只消費 TickBase Account 的網頁通行金鑰登入端點，不保存金鑰、不另發登入狀態，也不改變 `/me/news` 的訂閱權限判斷。Dashboard 仍是憑證建立、命名與撤銷的管理入口；News 登入頁的通行金鑰區塊連往 `ACCOUNT_DASHBOARD_URL/settings#passkeys`。

- 開關：`PUBLIC_NEWS_PASSKEY_SIGN_IN_ENABLED`（`env.js` 執行時讀取，預設關閉）。另受 Account 端的 `PASSKEYS_NEWS_ENABLED` / `PASSKEYS_NEWS_LOGIN` 與瀏覽器 WebAuthn 支援控制。
- 流程：沿用 `ACCOUNT_API_BASE_URL` 與 `accountRequest`，先取得 `GET /auth/web/csrf-token`，再 `POST /auth/web/passkeys/login/options`，於 `news.thetickbase.com` 執行 `navigator.credentials.get({ publicKey })`，序列化後 `POST /auth/web/passkeys/login/verify`。成功後丟棄舊 CSRF token（下一次 mutation 重新取得），清除前一個帳號的查詢快取，呼叫 `getAccountSession` 讀取 `/me/news`，再沿用既有登入導向與受限狀態。
- 失敗處理：取消、不支援、422、429、403/404 顯示通用本地化訊息，不把 Account 錯誤內容寫入前端日誌，也不清除既有登入方式；密碼與 OTP 等復原路徑維持可用。CSRF 419 會清除快取 token 並重試一次。
- 驗收：`npm run typecheck`、`npm test`、`npm run build`、`git diff --check`。Playwright 虛擬驗證器旅程使用本地 build、Playwright route 與同機兄弟庫 `tickbase/apps/account` 的真實 Laravel kernel（隔離 SQLite、`MAIL_MAILER=array`、免 listener）；`apps/public-web/e2e/support/account-kernel.php` 是測試橋接，不屬於正式執行路徑。可重跑腳本見 `.agent-tmp/T-20261216-29/verify.sh`。

```bash
cd apps/public-web
E2E_BASE_URL=http://localhost:18103 TICKBASE_PASSKEY_E2E=1 \
  npx playwright test e2e/passkey-sign-in.spec.ts --retries=0
```
