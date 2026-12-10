# 註冊 WhatsApp 驗證設定

註冊時，伺服器使用 Twilio Messaging API 發送範本 `aieco_phone_allow`（Content SID `HXa26e0d4152536f7413e3078ede510f41`）。請確認範本已獲 WhatsApp 批准，並且變數 `1` 是一次性驗證碼；發送號碼須已在 Twilio 啟用 WhatsApp。這個 Content SID 不是 Twilio Verify Service SID。

在正式伺服器的 `lifebuoy/.env` 設定以下值，使用真實資料取代佔位文字：

```dotenv
TWILIO_ACCOUNT_SID=AC你的帳戶SID
TWILIO_AUTH_TOKEN=你的AuthToken
TWILIO_WHATSAPP_FROM=+你的WhatsApp發送號碼
WHATSAPP_VERIFICATION_SECRET=至少32字元的隨機秘密
```

正式環境直接執行 Nuxt `.output/server/index.mjs` 時不會自動讀取 `.env`；請同時在 aaPanel／程序管理器設定以上環境變數，讓 Node 程序啟動時讀到它們。

可在伺服器使用 `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` 產生隨機秘密，並把結果填入 `.env`。不要將 `.env`、Auth Token 或秘密提交至 GitHub。所有伺服器實例須使用相同秘密；更換秘密會令尚未完成的驗證失效。

更新後端原始碼後，執行 `npm run migrate`（包含 021 和 022），再執行 `npm run build` 並依現有部署方式重啟 Nuxt；安裝新版 App 後，在實際手機使用 WhatsApp 驗證註冊。舊版 App 沒有輸入驗證碼介面，後端啟用新註冊流程後，舊版 App 將不能註冊，已有帳戶仍可登入。請先協調 App 發布和後端更新。

香港 8 位電話號碼會自動補上 `+852`，其他地區須輸入國際區號。驗證碼 10 分鐘有效，同一號碼每次發送至少相隔 2 分鐘，從首次發送起一小時內最多 5 次（包括首次），每個驗證碼最多試 5 次。用戶驗證的電話保存在帳戶資料中，刪除帳戶時一併刪除；不會自動公開或分享。發送及驗證會產生 Twilio 費用，請在 Twilio 設定適合的地區及使用量限制。
