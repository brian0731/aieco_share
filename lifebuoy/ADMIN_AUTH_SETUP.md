# 後台管理員帳號

## SMTP 設定

在伺服器的 `lifebuoy/.env` 設定 QQ 郵箱 SMTP。465 埠使用 SSL。

```dotenv
MAIL_DRIVER=smtp
MAIL_HOST=smtp.qq.com
MAIL_PORT=465
MAIL_USERNAME=你的 QQ 郵箱帳號
MAIL_PASSWORD=QQ 郵箱 SMTP 授權碼
MAIL_ENCRYPTION=ssl
MAIL_FROM=info@aieco.hk
MAIL_NAME=AIECO.HK
```

QQ 郵箱的 SMTP 密碼欄須填郵箱設定中生成的 SMTP 授權碼。`MAIL_FROM` 必須是 QQ SMTP 帳戶允許使用的寄件人地址。

首次建立管理員前，在同一 `.env` 設定最少 24 字元的隨機初始設定碼：

```dotenv
ADMIN_SETUP_CODE=填入一段只供首次登記使用的隨機長字串
```

設定碼只用於建立第一個管理員。第一個帳號完成電郵驗證後，往後的新增帳號必須由已登入的管理員在「管理員」清單發起。後台帳號不會開放自助建立管理員權限。

## 執行

部署 Nuxt 後端及本目錄的 Prisma migration：

```powershell
npm run migrate
npm run build
```

重新啟動 Nuxt 服務後，開啟後台，選擇「首次登記管理員」，填入管理員帳號、密碼、電郵和 `ADMIN_SETUP_CODE`，再輸入收到的六位驗證碼。

登入時每次都會向已登記電郵發送六位驗證碼。管理員可以在「管理員」清單新增帳號、刪除其他帳號及更改自己的密碼。更改密碼後，系統會撤銷該管理員所有登入工作階段。

`MAIL_USERNAME`、`MAIL_PASSWORD`、`ADMIN_SETUP_CODE` 只應保存在伺服器 `.env`，不要提交到 GitHub。部署前請把設定寫入正式伺服器的 `.env`。
