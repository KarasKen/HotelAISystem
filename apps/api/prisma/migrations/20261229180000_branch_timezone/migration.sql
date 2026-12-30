-- 分店当地时区（IANA）。老数据默认 Asia/Shanghai，不影响已有用户。
ALTER TABLE "hotel_branches" ADD COLUMN "timezone" TEXT NOT NULL DEFAULT 'Asia/Shanghai';
