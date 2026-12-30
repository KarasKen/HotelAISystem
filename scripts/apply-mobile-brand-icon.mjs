#!/usr/bin/env node
/** 打包期间把已下载的品牌图标写进 app.json，不改其它字段。 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appJsonPath = path.join(root, "apps", "mobile", "app.json");
const iconPath = path.join(root, "apps", "mobile", "assets", "brand-icon.png");
if (!fs.existsSync(iconPath)) process.exit(0);

const appJson = JSON.parse(fs.readFileSync(appJsonPath, "utf8"));
appJson.expo.icon = "./assets/brand-icon.png";
appJson.expo.android = appJson.expo.android ?? {};
appJson.expo.android.adaptiveIcon = {
  ...(appJson.expo.android.adaptiveIcon ?? {}),
  foregroundImage: "./assets/brand-icon.png",
};
fs.writeFileSync(appJsonPath, `${JSON.stringify(appJson, null, 2)}\n`, "utf8");
console.log("已把当前 App 图标写进本次手机打包配置");
