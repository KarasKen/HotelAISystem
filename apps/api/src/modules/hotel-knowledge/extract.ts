import { inflateRawSync } from "node:zlib";

const TEXT_EXT = new Set([
  "txt", "md", "markdown", "csv", "tsv", "json", "xml", "html", "htm", "log",
  "yaml", "yml", "ini", "rtf", "srt", "vtt", "text", "opml", "mm", "mmap",
]);
const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp"]);
const URL_RE = /https?:\/\/[^\s<>"'）)】\]]+/gi;
const MAX_FETCH = 5;
const MAX_REMOTE_BYTES = 1_000_000;

export type GatheredMaterial = {
  kind: "text" | "file" | "image" | "pdf" | "url";
  title: string;
  text: string;
  images: string[];
  mime: string;
  originalName: string;
  original: Buffer | null;
};

export async function gatherMaterial(input: {
  text?: string;
  file_name?: string;
  file_data_url?: string;
  url?: string;
}): Promise<GatheredMaterial> {
  const pasted = (input.text ?? "").trim();
  const pageUrl = (input.url ?? "").trim();
  const fileName = (input.file_name ?? "").trim();
  const dataUrl = (input.file_data_url ?? "").trim();

  let material: GatheredMaterial;
  if (pageUrl) {
    const text = await fetchPublicText(pageUrl);
    material = {
      kind: "url",
      title: pageUrl,
      text,
      images: [],
      mime: "text/plain",
      originalName: pageUrl,
      original: Buffer.from(text, "utf8"),
    };
  } else if (dataUrl) {
    material = decodeFile(fileName || "上传文件", dataUrl);
  } else if (pasted) {
    material = {
      kind: "text",
      title: pasted.slice(0, 24) || "粘贴文本",
      text: pasted,
      images: [],
      mime: "text/plain",
      originalName: "粘贴文本.txt",
      original: Buffer.from(pasted, "utf8"),
    };
  } else {
    throw new Error("请粘贴文本、上传文件，或填写链接");
  }

  if (pasted && material.kind !== "text") {
    material.text = `${pasted}\n\n${material.text}`.trim();
  }

  const extras = await pullEmbeddedUrls(material.text, pageUrl);
  if (extras) material.text = `${material.text}\n\n${extras}`.trim();
  material.text = material.text.slice(0, 24_000);
  if (!material.text.trim() && material.images.length === 0) {
    throw new Error("没有读出可用文字。图片请换清晰截图；PDF 请使用可选中文字的文件，或直接粘贴正文。");
  }
  return material;
}

function decodeFile(fileName: string, dataUrl: string): GatheredMaterial {
  const match = dataUrl.match(/^data:([^;,]+)?(;base64)?,([\s\S]+)$/i);
  if (!match || !match[3]) throw new Error("文件内容无法识别");
  const mime = (match[1] || "").toLowerCase();
  const payload = match[2] ? Buffer.from(match[3], "base64") : Buffer.from(decodeURIComponent(match[3]), "utf8");
  if (payload.length > 6_000_000) throw new Error("文件请小于 6MB");
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";

  const base = { mime: mime || "application/octet-stream", originalName: fileName, original: payload };
  if (mime.startsWith("image/") || IMAGE_EXT.has(ext)) {
    return {
      kind: "image",
      title: fileName,
      text: "",
      images: [dataUrl.slice(0, 8_000_000)],
      ...base,
    };
  }
  if (mime.includes("pdf") || ext === "pdf") {
    const text = extractPdfText(payload);
    if (text.length < 8) {
      throw new Error("这份 PDF 没抽出可读文字，请换可选中文字的 PDF，或直接粘贴正文");
    }
    return { kind: "pdf", title: fileName, text, images: [], ...base };
  }
  if (ext === "docx" || mime.includes("wordprocessingml")) {
    const xml = readZipEntry(payload, "word/document.xml");
    if (!xml) throw new Error("无法读取这个 Word 文档，请另存为 docx 再试");
    const text = htmlToText(xml.replace(/<w:p[ >]/g, "\n"));
    if (!text.trim()) throw new Error("Word 文档里没有读出文字");
    return { kind: "file", title: fileName, text, images: [], ...base };
  }
  if (ext === "xlsx" || mime.includes("spreadsheetml")) {
    const xml = readZipEntry(payload, "xl/sharedStrings.xml") ?? "";
    const text = htmlToText(xml);
    if (!text.trim()) throw new Error("表格里没有读出文字");
    return { kind: "file", title: fileName, text, images: [], ...base };
  }
  if (ext === "pptx" || mime.includes("presentationml")) {
    const text = readZipTexts(payload, (name) => name.startsWith("ppt/slides/slide"))
      .map((part) => htmlToText(part))
      .join("\n");
    if (!text.trim()) throw new Error("演示文稿里没有读出文字");
    return { kind: "file", title: fileName, text, images: [], ...base };
  }
  if (ext === "xmind") {
    const json = readZipEntry(payload, "content.json");
    const xml = readZipEntry(payload, "content.xml");
    const text = json ? flattenJsonText(json) : xml ? htmlToText(xml) : "";
    if (!text.trim()) throw new Error("思维导图里没有读出文字");
    return { kind: "file", title: fileName, text, images: [], ...base };
  }
  if (ext === "doc" || ext === "xls" || ext === "ppt") {
    const text = extractBinaryStrings(payload);
    if (text.length < 8) throw new Error("旧版 Office 文件没有读出文字，请另存为 docx / xlsx / pptx");
    return { kind: "file", title: fileName, text, images: [], ...base };
  }
  if (
    TEXT_EXT.has(ext) ||
    mime.startsWith("text/") ||
    mime.includes("json") ||
    mime.includes("xml") ||
    mime === "" ||
    mime === "application/octet-stream"
  ) {
    const text = payload.toString("utf8").replace(/^\uFEFF/, "");
    if (ext === "html" || ext === "htm" || mime.includes("html")) {
      return { kind: "file", title: fileName, text: htmlToText(text), images: [], ...base };
    }
    if (ext === "rtf" || mime.includes("rtf")) {
      return { kind: "file", title: fileName, text: text.replace(/\\[a-z]+\d* ?|[{}]/g, " "), images: [], ...base };
    }
    if (ext === "mm" || ext === "mmap" || ext === "opml") {
      return { kind: "file", title: fileName, text: htmlToText(text), images: [], ...base };
    }
    return { kind: "file", title: fileName, text, images: [], ...base };
  }
  throw new Error("暂不支持这个格式。可用文本、Word、Excel、PPT、PDF、图片、思维导图（xmind / mm / opml）或网页链接");
}

async function pullEmbeddedUrls(text: string, skip: string): Promise<string> {
  const found = [...text.matchAll(URL_RE)].map((m) => m[0].replace(/[.,;]+$/, ""));
  const unique = [...new Set(found)].filter((url) => url !== skip).slice(0, MAX_FETCH);
  const blocks: string[] = [];
  for (const url of unique) {
    try {
      const body = await fetchPublicText(url);
      if (body.trim()) blocks.push(`【链接正文 ${url}】\n${body.slice(0, 6000)}`);
    } catch {
      blocks.push(`【链接未能读取 ${url}】`);
    }
  }
  return blocks.join("\n\n");
}

function isPublicHttp(url: URL): boolean {
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return false;
  if (host === "0.0.0.0" || host === "::1" || host === "::") return false;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return false;
  if (host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80")) return false;
  return true;
}

async function fetchPublicText(raw: string): Promise<string> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("链接格式不正确");
  }
  if (!isPublicHttp(url)) throw new Error("只支持公网 http/https 链接");
  const res = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(12_000),
    headers: { "User-Agent": "HotelAIKnowledge/1.0", Accept: "text/html,application/pdf,text/plain,*/*" },
  });
  const finalUrl = new URL(res.url);
  if (!isPublicHttp(finalUrl)) throw new Error("链接跳转到了内网地址，已拒绝读取");
  if (!res.ok) throw new Error(`链接读取失败（${res.status}）`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_REMOTE_BYTES) throw new Error("链接内容过大");
  const ctype = (res.headers.get("content-type") ?? "").toLowerCase();
  if (ctype.includes("pdf") || raw.toLowerCase().includes(".pdf")) {
    const text = extractPdfText(buf);
    if (text.length < 8) throw new Error("链接里的 PDF 没有抽出可读文字");
    return text;
  }
  const text = buf.toString("utf8");
  return ctype.includes("html") || text.trimStart().startsWith("<") ? htmlToText(text) : text.slice(0, 12_000);
}

function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, " ")
    .trim();
}

function extractPdfText(buf: Buffer): string {
  const latin = buf.toString("latin1");
  const chunks: string[] = [];
  const re = /\(((?:\\.|[^\\)]){1,800})\)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(latin))) {
    const text = unescapePdf(match[1] ?? "");
    if (/[\u4e00-\u9fffA-Za-z0-9]{2,}/.test(text)) chunks.push(text);
    if (chunks.join("").length > 20_000) break;
  }
  return chunks.join(" ").replace(/\s+/g, " ").trim();
}

function unescapePdf(input: string): string {
  return input
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "")
    .replace(/\\t/g, " ")
    .replace(/\\\(/g, "(")
    .replace(/\\\)/g, ")")
    .replace(/\\\\/g, "\\");
}

function flattenJsonText(raw: string): string {
  try {
    const data: unknown = JSON.parse(raw);
    const bits: string[] = [];
    const walk = (node: unknown) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        node.forEach(walk);
        return;
      }
      const row = node as { title?: unknown; children?: unknown; attached?: unknown };
      if (typeof row.title === "string" && row.title.trim()) bits.push(row.title.trim());
      walk(row.children);
      walk(row.attached);
      for (const value of Object.values(row)) {
        if (value && typeof value === "object") walk(value);
      }
    };
    walk(data);
    return [...new Set(bits)].join("\n");
  } catch {
    return "";
  }
}

function extractBinaryStrings(buf: Buffer): string {
  const utf16: string[] = [];
  for (let i = 0; i + 8 < buf.length; i += 2) {
    let text = "";
    for (let j = i; j + 1 < buf.length && text.length < 80; j += 2) {
      const code = buf.readUInt16LE(j);
      if (code === 0) break;
      if (code < 32 || code > 0xffef) {
        text = "";
        break;
      }
      text += String.fromCharCode(code);
    }
    if (/[\u4e00-\u9fffA-Za-z]{4,}/.test(text)) utf16.push(text);
    if (utf16.join("").length > 12_000) break;
  }
  return [...new Set(utf16)].join("\n");
}

function readZipTexts(buf: Buffer, match: (name: string) => boolean): string[] {
  const texts: string[] = [];
  let offset = 0;
  while (offset + 30 < buf.length) {
    if (buf.readUInt32LE(offset) !== 0x04034b50) break;
    const method = buf.readUInt16LE(offset + 8);
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const fileName = buf.slice(offset + 30, offset + 30 + nameLen).toString("utf8");
    const dataStart = offset + 30 + nameLen + extraLen;
    if (compSize === 0 || dataStart + compSize > buf.length) break;
    const data = buf.subarray(dataStart, dataStart + compSize);
    if (match(fileName)) {
      try {
        const text = method === 0 ? data.toString("utf8") : method === 8 ? inflateRawSync(data).toString("utf8") : "";
        if (text) texts.push(text);
      } catch {
        /* skip broken entry */
      }
    }
    offset = dataStart + compSize;
  }
  return texts;
}

function readZipEntry(buf: Buffer, name: string): string | null {
  let offset = 0;
  while (offset + 30 < buf.length) {
    if (buf.readUInt32LE(offset) !== 0x04034b50) return null;
    const method = buf.readUInt16LE(offset + 8);
    const compSize = buf.readUInt32LE(offset + 18);
    const nameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);
    const fileName = buf.slice(offset + 30, offset + 30 + nameLen).toString("utf8");
    const dataStart = offset + 30 + nameLen + extraLen;
    if (compSize === 0 || dataStart + compSize > buf.length) return null;
    const data = buf.subarray(dataStart, dataStart + compSize);
    if (fileName === name) {
      if (method === 0) return data.toString("utf8");
      if (method === 8) return inflateRawSync(data).toString("utf8");
      return null;
    }
    offset = dataStart + compSize;
  }
  return null;
}
