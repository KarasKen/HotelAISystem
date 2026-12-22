#!/usr/bin/env node
/**
 * 界面多语言词条检查。
 *
 *   node scripts/i18n-check.mjs            报告：未包 t() 的中文、各语言漏词/多余词
 *   node scripts/i18n-check.mjs --keys     把全部词条写到 scripts/.i18n-keys.json
 *   node scripts/i18n-check.mjs --strict   有任何问题时退出码为 1（CI 用）
 *
 * 词条 = `t("原文")` / `tk("原文")` 的第一个字面量参数。
 * 确实不该翻译的中文（正则、语音比对、发给服务端的内容）在同一行或上一行写 `i18n-ignore`。
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCAN = [
  "packages/client-core/src",
  "packages/api-client/src",
  "apps/portal-web/src",
  "apps/mobile/src",
  "apps/mobile/App.tsx",
];
const CATALOG_DIR = path.join(root, "packages/client-core/src/i18n/catalogs");
const CN = /[\u4e00-\u9fff]/;
const args = new Set(process.argv.slice(2));

function listFiles(target) {
  const abs = path.join(root, target);
  if (!fs.existsSync(abs)) return [];
  if (fs.statSync(abs).isFile()) return [abs];
  const out = [];
  for (const name of fs.readdirSync(abs)) {
    if (name === "node_modules" || name === "dist") continue;
    const full = path.join(abs, name);
    if (fs.statSync(full).isDirectory()) {
      if (full === CATALOG_DIR) continue;
      out.push(...listFiles(path.relative(root, full)));
    } else if (/\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts")) out.push(full);
  }
  return out;
}

const keys = new Map(); // 原文 → 首次出现位置
const leftovers = [];
const dynamicCalls = [];

for (const file of SCAN.flatMap(listFiles)) {
  const src = fs.readFileSync(file, "utf8");
  const lines = src.split(/\r?\n/);
  const sf = ts.createSourceFile(
    file,
    src,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const rel = path.relative(root, file).replace(/\\/g, "/");
  const lineOf = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
  const ignored = (line) => /i18n-ignore/.test(lines[line] ?? "") || /i18n-ignore/.test(lines[line - 1] ?? "");

  const visit = (node, insideKey) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && /^(t|tk)$/.test(node.expression.text)) {
      const first = node.arguments[0];
      if (first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))) {
        if (!keys.has(first.text)) keys.set(first.text, `${rel}:${lineOf(first) + 1}`);
      } else if (first && node.expression.text === "tk") {
        dynamicCalls.push(`${rel}:${lineOf(node) + 1}`);
      }
      node.arguments.forEach((arg, i) => visit(arg, i === 0));
      return;
    }
    let text = null;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) text = node.text;
    else if (ts.isTemplateExpression(node)) text = node.getText(sf);
    else if (ts.isJsxText(node)) text = node.text.trim();
    if (text && CN.test(text) && !insideKey && !ignored(lineOf(node))) {
      leftovers.push(`${rel}:${lineOf(node) + 1}  ${text.replace(/\s+/g, " ").slice(0, 80)}`);
    }
    ts.forEachChild(node, (child) => visit(child, false));
  };
  visit(sf, false);
}

function loadCatalog(file) {
  const src = fs.readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const map = new Map();
  const walk = (node) => {
    if (ts.isPropertyAssignment(node) && ts.isObjectLiteralExpression(node.parent)) {
      const name = node.name;
      const keyText = ts.isStringLiteral(name) || ts.isIdentifier(name) ? name.text : null;
      const init = node.initializer;
      if (keyText !== null && (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init))) {
        map.set(keyText, init.text);
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(sf);
  return map;
}

const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
let problems = 0;

console.log(`词条 ${keys.size} 条`);
if (leftovers.length) {
  problems += leftovers.length;
  console.log(`\n未包 t()/tk() 的中文 ${leftovers.length} 处：`);
  for (const row of leftovers) console.log("  " + row);
}
if (dynamicCalls.length) {
  console.log(`\ntk() 参数不是字面量（收集不到词条）${dynamicCalls.length} 处：`);
  for (const row of dynamicCalls) console.log("  " + row);
}

const catalogFiles = fs.existsSync(CATALOG_DIR)
  ? fs.readdirSync(CATALOG_DIR).filter((n) => n.endsWith(".ts") && n !== "index.ts")
  : [];
console.log("\n各语言字典：");
for (const name of catalogFiles.sort()) {
  const catalog = loadCatalog(path.join(CATALOG_DIR, name));
  const missing = [...keys.keys()].filter((k) => !catalog.has(k));
  const stale = [...catalog.keys()].filter((k) => !keys.has(k));
  const badParams = [...keys.keys()].filter(
    (k) => catalog.has(k) && placeholders(k) !== placeholders(catalog.get(k)),
  );
  problems += missing.length + badParams.length;
  console.log(
    `  ${name.padEnd(10)} 已译 ${catalog.size - stale.length}/${keys.size}` +
      (missing.length ? `  漏 ${missing.length}` : "") +
      (stale.length ? `  多余 ${stale.length}` : "") +
      (badParams.length ? `  占位符不符 ${badParams.length}` : ""),
  );
  if (args.has("--verbose")) {
    for (const k of missing.slice(0, 50)) console.log(`      漏: ${k}`);
    for (const k of badParams) console.log(`      占位符: ${k} → ${catalog.get(k)}`);
    for (const k of stale.slice(0, 50)) console.log(`      多余: ${k}`);
  }
}

if (args.has("--keys")) {
  const out = path.join(root, "scripts/.i18n-keys.json");
  const data = Object.fromEntries([...keys.entries()].map(([k, where]) => [k, where]));
  fs.writeFileSync(out, JSON.stringify(data, null, 2) + "\n");
  console.log(`\n已写出 ${path.relative(root, out)}`);
}

if (args.has("--strict") && problems > 0) process.exit(1);
