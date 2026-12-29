#!/usr/bin/env node
/**
 * 把译者分批写的 JSON 合进语言字典。
 *
 *   node scripts/i18n-merge.mjs <语言代码> <批次.json> [更多批次.json...] [--prune]
 *
 * --prune：顺带删掉源码里已不再使用的旧词条。
 * 批次文件是 { "简体中文原文": "译文" }。与字典里已有的条目合并（批次优先），
 * 按词条在源码中首次出现的顺序写回 packages/client-core/src/i18n/catalogs/<语言代码>.ts。
 * 词条顺序取自 scripts/.i18n-keys.json（先跑 `node scripts/i18n-check.mjs --keys`）。
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const argv = process.argv.slice(2);
const prune = argv.includes("--prune");
const [code, ...batchFiles] = argv.filter((a) => a !== "--prune");
if (!code || (!batchFiles.length && !prune)) {
  console.error("用法: node scripts/i18n-merge.mjs <语言代码> <批次.json> [...]");
  process.exit(1);
}
const target = path.join(root, "packages/client-core/src/i18n/catalogs", `${code}.ts`);
if (!fs.existsSync(target)) {
  console.error(`没有这门语言的字典文件: ${path.relative(root, target)}`);
  process.exit(1);
}

function readCatalog(file) {
  const sf = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const map = new Map();
  const walk = (node) => {
    if (ts.isPropertyAssignment(node)) {
      const name = node.name;
      const key = ts.isStringLiteral(name) || ts.isIdentifier(name) ? name.text : null;
      const init = node.initializer;
      if (key !== null && (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init))) {
        map.set(key, init.text);
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(sf);
  return map;
}

const merged = readCatalog(target);
for (const file of batchFiles) {
  const batch = JSON.parse(fs.readFileSync(path.resolve(file), "utf8"));
  for (const [key, value] of Object.entries(batch)) {
    if (typeof value === "string" && value.trim()) merged.set(key, value);
  }
}

const keysFile = path.join(root, "scripts/.i18n-keys.json");
const order = fs.existsSync(keysFile) ? Object.keys(JSON.parse(fs.readFileSync(keysFile, "utf8"))) : [];
if (prune && !order.length) {
  console.error("--prune 需要先跑 `node scripts/i18n-check.mjs --keys` 生成词条清单");
  process.exit(1);
}
const known = new Set(order);
const ordered = [
  ...order.filter((k) => merged.has(k)),
  ...(prune ? [] : [...merged.keys()].filter((k) => !known.has(k))),
];

const body = ordered.map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(merged.get(k))},`).join("\n");
fs.writeFileSync(
  target,
  `const catalog: Record<string, string> = {\n${body}\n};\n\nexport default catalog;\n`,
);
console.log(`${code}: 共 ${ordered.length} 条，写入 ${path.relative(root, target)}`);
