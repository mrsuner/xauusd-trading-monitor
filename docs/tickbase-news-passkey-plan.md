# TickBase News 網頁通行金鑰登入計畫

本機已實作（未部署），僅規劃網頁。查核版本 `8af087367` · 更新 2026-12-16

候選 RP ID `thetickbase.com` · Origin `https://news.thetickbase.com` · [WebAuthn](https://www.w3.org/TR/webauthn-3/)

## 整合設計

News 僅消費 TickBase Account 的登入服務。依賴 tickbase 的 docs/features/passkey-sign-in-plan.md。由 Dashboard 建立、命名與撤銷憑證，News 安全設定連往經確認的 Dashboard 管理入口。public-api、notification 與 News 資料庫不保存金鑰，也不另發登入狀態。

在 AuthPage 增加明確按鈕。沿用 accountRequest、ACCOUNT_API_BASE_URL 與現有跨站請求防護（CSRF）。依序 POST /auth/web/passkeys/login/options 取得 publicKey 和 ceremonyId，由瀏覽器在 https://news.thetickbase.com 完成驗證，再 POST /auth/web/passkeys/login/verify 送出 ceremonyId 與 credential。沿用登入回應，清除舊 csrfToken、更新查詢快取，呼叫 getAccountSession 讀取 /me/news。驗證成功但無訂閱權限時顯示原有受限狀態。

上線前由兩庫共用一份契約測試資料，覆蓋成功、取消、過期、帳號停權及無 News 權限。Account 先發布相容端點，News 再開啟按鈕。不得直接將 Account 的錯誤內容寫入前端日誌。

**專案驗收** 跨庫測試 Dashboard 建立、News 登入、撤銷後重新登入失敗。測試切換帳號不殘留舊摘要、偏好或通知，過期請求重取 CSRF。關閉 News 按鈕不影響匿名閱讀、帳密登入或 Dashboard。

## 發布順序與回退

先由 Account 核准 News 完整來源、跨來源 Cookie 與 CSRF，測試環境獨立 RP ID。由 Account 驗證挑戰值、本人驗證、簽章與歸屬。News 只處理瀏覽器結果，不記錄憑證內容。

1. 先測 API 契約、逾期、來源不符與並行重送。再用 Playwright 虛擬驗證器完成跨站旅程，取消或不支援時保留舊登入。
2. 本機全過再進 Staging，真機檢查 Safari 與 Chrome。首批只開內部帳號，追蹤成功與備援比例。權限異常立即停用 News 入口並從 Account 移除 News 來源，不刪共享憑證。

## 程式與文件依據

- [`apps/public-web/src/features/account/domain/api.ts`](../apps/public-web/src/features/account/domain/api.ts)
- [`apps/public-web/src/features/account/ui/AuthPage.tsx`](../apps/public-web/src/features/account/ui/AuthPage.tsx)
- [`apps/public-web/src/features/account/domain/queries.ts`](../apps/public-web/src/features/account/domain/queries.ts)
