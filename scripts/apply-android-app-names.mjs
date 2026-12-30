#!/usr/bin/env node
/**
 * 打包后把桌面图标名字写成跟系统语言走。
 * Expo prebuild 会把 app.json 的 name 写死进所有语言，所以必须在生成 Android 工程之后再改。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const names = JSON.parse(fs.readFileSync(path.join(root, "scripts", "app-display-names.json"), "utf8"));
const resDir = path.join(root, "apps", "mobile", "android", "app", "src", "main", "res");
const manifestPath = path.join(root, "apps", "mobile", "android", "app", "src", "main", "AndroidManifest.xml");

if (!fs.existsSync(resDir) || !fs.existsSync(manifestPath)) {
  throw new Error("还没有 Android 工程，请先 expo prebuild");
}

const folders = {
  "zh-CN": ["values-zh-rCN", "values-b+zh+Hans"],
  "zh-TW": ["values-zh-rTW", "values-zh-rHK", "values-b+zh+Hant"],
  en: ["values-en"],
  ja: ["values-ja"],
  ko: ["values-ko"],
  th: ["values-th"],
  vi: ["values-vi"],
  id: ["values-in", "values-id"],
  es: ["values-es"],
  fr: ["values-fr"],
  de: ["values-de"],
  it: ["values-it"],
  pt: ["values-pt", "values-pt-rBR", "values-pt-rPT"],
  ru: ["values-ru"],
};

function escapeXml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "\\'");
}

function writeAppName(dirName, label) {
  const dir = path.join(resDir, dirName);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "strings.xml");
  let xml = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n</resources>\n';
  const line = `  <string name="app_name">${escapeXml(label)}</string>`;
  if (/<string name="app_name">[\s\S]*?<\/string>/.test(xml)) {
    xml = xml.replace(/<string name="app_name">[\s\S]*?<\/string>/, line.trim());
  } else if (xml.includes("</resources>")) {
    xml = xml.replace("</resources>", `${line}\n</resources>`);
  } else {
    xml = `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n${line}\n</resources>\n`;
  }
  fs.writeFileSync(file, xml, "utf8");
}

writeAppName("values", names["zh-CN"]);
for (const [code, dirs] of Object.entries(folders)) {
  const label = names[code];
  if (!label) continue;
  for (const dir of dirs) writeAppName(dir, label);
}

let manifest = fs.readFileSync(manifestPath, "utf8");
manifest = manifest.replace(/android:label="[^"]*"/g, 'android:label="@string/app_name"');
fs.writeFileSync(manifestPath, manifest, "utf8");
console.log("已写入按系统语言显示的应用名");
