-- 界面语言记在账号上，换设备、快速登录多窗口都跟账号走
ALTER TABLE "accounts" ADD COLUMN "ui_locale" TEXT;
