#!/usr/bin/env node
/* =========================================================
 *  本地站点图标抓取脚本（用于只能本地 / 内网访问的站点）
 *  ---------------------------------------------------------
 *  在本机直接访问站点，抓取网站图标并保存为图片文件：
 *    1. 读取页面 <link rel="icon"> 等声明的图标
 *    2. 依次尝试站点根目录的 /favicon.ico、/apple-touch-icon.png
 *    3. 保存为 png / jpg / gif / webp / svg（ICO 会自动转为 PNG）
 *  之后在后台编辑站点，点击图标「上传」选择对应文件即可。
 *
 *  需要 Node.js 18+（无第三方依赖），示例：
 *    node scripts/fetch-icons.mjs --api https://nav.example.com
 *    node scripts/fetch-icons.mjs --file nav-backup.json
 *    node scripts/fetch-icons.mjs http://192.168.1.10:8080
 * ========================================================= */

import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 NavPageIconFetcher/1.0";
const LIMITS = { html: 512 * 1024, image: 3 * 1024 * 1024 };

/* ---------- 命令行参数 ---------- */

function usage() {
  return `用法：
  node scripts/fetch-icons.mjs [选项] [网址...]

数据来源（三选一或组合）：
  -f, --file <文件>      后台导出的备份 JSON（如 nav-backup.json）
      --api <地址>       Worker 地址（自动读取 <地址>/api/data）
  [网址...]              直接传入站点地址，如 http://192.168.1.10:8080

选项：
  -o, --out <目录>       图片输出目录（默认 fetched-icons）
      --page <模式>      auto：有内网地址优先抓内网地址（默认）；url：始终用外网地址
      --all              已有上传图标（data: 图片）的站点也一并导出
  -H, --header <头>      附加请求头，可重复，例如 -H "Cookie: a=b"
      --insecure         忽略 HTTPS 证书校验（自签名证书的内网站点）
      --timeout <毫秒>   单次请求超时（默认 8000）
      --concurrency <n>  并发数（默认 4，最大 16）
  -h, --help             显示本帮助

示例：
  node scripts/fetch-icons.mjs --api https://nav.example.com
  node scripts/fetch-icons.mjs -f nav-backup.json -o my-icons
  node scripts/fetch-icons.mjs http://192.168.1.5:3000 http://nas.local`;
}

function parseArgs(argv) {
  const opts = {
    out: "fetched-icons",
    file: "",
    api: "",
    timeout: 8000,
    concurrency: 4,
    headers: [],
    all: false,
    page: "auto",
    insecure: false,
    help: false,
    urls: [],
  };
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i];
    let val = null;
    if (a.startsWith("--") && a.includes("=")) {
      const p = a.indexOf("=");
      val = a.slice(p + 1);
      a = a.slice(0, p);
    }
    const next = () => {
      if (val !== null) return val;
      if (i + 1 >= argv.length) throw new Error("参数 " + a + " 缺少取值");
      return argv[++i];
    };
    switch (a) {
      case "-h":
      case "--help":
        opts.help = true;
        break;
      case "-o":
      case "--out":
        opts.out = next();
        break;
      case "-f":
      case "--file":
        opts.file = next();
        break;
      case "--api":
        opts.api = next();
        break;
      case "--timeout":
        opts.timeout = Number(next());
        break;
      case "--concurrency":
        opts.concurrency = Number(next());
        break;
      case "-H":
      case "--header":
        opts.headers.push(next());
        break;
      case "--all":
        opts.all = true;
        break;
      case "--page":
        opts.page = next();
        break;
      case "--insecure":
        opts.insecure = true;
        break;
      default:
        if (a.startsWith("-")) throw new Error("未知参数：" + a + "（使用 --help 查看帮助）");
        opts.urls.push(a);
    }
  }
  if (!["auto", "url"].includes(opts.page)) throw new Error("--page 只能是 auto 或 url");
  if (!Number.isFinite(opts.timeout) || opts.timeout < 500) throw new Error("--timeout 必须是不小于 500 的毫秒数");
  if (!Number.isFinite(opts.concurrency) || opts.concurrency < 1) opts.concurrency = 1;
  opts.concurrency = Math.min(Math.floor(opts.concurrency), 16);
  return opts;
}

/* ---------- 数据读取 ---------- */

function normalizeSections(input) {
  if (Array.isArray(input)) return input;
  if (input && Array.isArray(input.links)) return input.links;
  throw new Error("数据格式无法识别：需要后台导出的导航数据数组（或 { links: [...] }）");
}

function flattenSections(sections) {
  const sites = [];
  const pick = (item, section, group) => {
    if (!item || typeof item !== "object") return;
    const url = String(item.url || "").trim();
    const intranet = String(item.intranet || "").trim();
    if (!url && !intranet) return;
    sites.push({
      section: String(section || ""),
      group: String(group || ""),
      title: String(item.title || "").trim(),
      url: url || intranet,
      intranet,
      icon: String(item.icon || "").trim(),
    });
  };
  for (const sec of sections) {
    if (!sec || typeof sec !== "object") continue;
    for (const item of sec.items || []) pick(item, sec.section, "");
    for (const g of sec.groups || []) {
      if (!g || typeof g !== "object") continue;
      for (const item of g.items || []) pick(item, sec.section, g.group);
    }
  }
  return sites;
}

function buildHeaders(opts) {
  const headers = { "User-Agent": UA };
  for (const h of opts.headers) {
    const idx = h.indexOf(":");
    if (idx <= 0) throw new Error('--header 格式应为 "名称: 值"');
    headers[h.slice(0, idx).trim()] = h.slice(idx + 1).trim();
  }
  return headers;
}

async function loadSites(opts) {
  const sites = [];
  let source = "";
  let sections = null;
  if (opts.file) {
    const raw = await fs.readFile(path.resolve(opts.file), "utf8");
    sections = normalizeSections(JSON.parse(raw));
    source = "文件 " + opts.file;
  } else if (opts.api) {
    const url = /\/api\/data\/?$/.test(opts.api.trim())
      ? opts.api.trim()
      : opts.api.trim().replace(/\/+$/, "") + "/api/data";
    let res;
    try {
      res = await fetchWithTimeout(url, { timeout: opts.timeout, headers: opts.headers });
    } catch (e) {
      throw new Error("读取 " + url + " 失败：" + describeError(e));
    }
    if (!res.ok) throw new Error("读取 " + url + " 失败：HTTP " + res.status);
    sections = normalizeSections(await res.json());
    source = url;
  }
  if (sections) sites.push(...flattenSections(sections));
  for (let u of opts.urls) {
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) u = "http://" + u;
    sites.push({ section: "", group: "", title: hostOf(u), url: u, intranet: "", icon: "" });
  }
  if (!sites.length) {
    throw new Error("没有可处理的站点：请用 --file 指定导出备份、--api 指定 Worker 地址，或直接传入网址");
  }
  return { sites, source };
}

/* ---------- 网络请求 ---------- */

async function fetchWithTimeout(url, { timeout, headers }) {
  return fetch(url, {
    redirect: "follow",
    headers,
    signal: AbortSignal.timeout(timeout),
  });
}

async function readBody(res, maxBytes) {
  if (!res.body) return Buffer.alloc(0);
  const lenHeader = Number(res.headers.get("content-length") || 0);
  if (lenHeader && lenHeader > maxBytes) {
    try { await res.body.cancel(); } catch {}
    throw new Error("文件过大（" + fmtBytes(lenHeader) + "）");
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch {}
        throw new Error("内容超过 " + fmtBytes(maxBytes) + " 限制");
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
  } finally {
    try { reader.releaseLock(); } catch {}
  }
  return Buffer.concat(chunks, total);
}

function describeError(e) {
  if (!e) return "未知错误";
  const msg = e.message || String(e);
  if (e.name === "TimeoutError" || /aborted due to timeout|timed out/i.test(msg)) return "超时";
  if (/fetch failed/i.test(msg)) {
    const c = e.cause;
    const code = c && (c.code || (Array.isArray(c.errors) && c.errors[0] && c.errors[0].code) || c.message);
    return code ? "连接失败（" + code + "）" : "连接失败";
  }
  return msg;
}

/* ---------- 页面图标解析 ---------- */

function parseAttrs(tag) {
  const attrs = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>`]+))/g;
  let m;
  while ((m = re.exec(tag))) {
    const key = m[1].toLowerCase();
    if (!(key in attrs)) attrs[key] = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4];
  }
  return attrs;
}

function decodeEntities(s) {
  return String(s || "").replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, code) => {
    const lower = code.toLowerCase();
    if (lower[0] === "#") {
      const cp = lower[1] === "x" ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : all;
    }
    const map = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
    return lower in map ? map[lower] : all;
  });
}

function iconSizeScore(sizes) {
  if (!sizes) return 0;
  if (/\bany\b/i.test(sizes)) return 1024;
  let max = 0;
  const re = /(\d+)\s*x\s*(\d+)/gi;
  let m;
  while ((m = re.exec(sizes))) max = Math.max(max, Math.min(Number(m[1]), Number(m[2])));
  return max;
}

function parseIconLinks(html, baseUrl) {
  const out = [];
  const re = /<link\b[^>]*>/gi;
  let m;
  let order = 0;
  while ((m = re.exec(html))) {
    const attrs = parseAttrs(m[0]);
    const rel = String(attrs.rel || "").toLowerCase().trim();
    if (!rel || /(^|\s)mask-icon(\s|$)/.test(rel)) continue;
    const isApple = /(^|\s)apple-touch-icon(-precomposed)?(\s|$)/.test(rel);
    const isIcon = /(^|\s)(shortcut\s+)?icon(\s|$)/.test(rel);
    if (!isApple && !isIcon) continue;
    const href = decodeEntities(attrs.href || "").trim();
    if (!href) continue;
    let abs = "";
    if (/^data:/i.test(href)) abs = href;
    else {
      try {
        abs = new URL(href, baseUrl).href;
      } catch {
        continue;
      }
    }
    if (!/^(https?:|data:)/i.test(abs)) continue;
    out.push({
      href: abs,
      score: isApple ? 1 : 0,
      size: iconSizeScore(attrs.sizes || ""),
      order: order++,
    });
  }
  out.sort((a, b) => a.score - b.score || b.size - a.size || a.order - b.order);
  return out.map((x) => x.href);
}

/* ---------- 图片格式识别与处理 ---------- */

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function isPng(buf, off = 0) {
  return buf.length >= off + 8 && buf.subarray(off, off + 8).equals(PNG_SIG);
}

function sniffImage(buf) {
  if (!buf || buf.length < 4) return null;
  if (isPng(buf, 0)) return "png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length >= 6) {
    const gif = buf.subarray(0, 6).toString("latin1");
    if (gif === "GIF87a" || gif === "GIF89a") return "gif";
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") {
    return "webp";
  }
  if (buf.length >= 6 && buf.readUInt16LE(0) === 0 && buf.readUInt16LE(2) === 1 && buf.readUInt16LE(4) > 0) return "ico";
  if (buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d) return "bmp";
  const head = buf.subarray(0, Math.min(buf.length, 1024)).toString("utf8").replace(/^\uFEFF/, "").trimStart().toLowerCase();
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) return "svg";
  return null;
}

function decodeDataUrl(s) {
  const m = /^data:(image\/[a-z0-9.+-]+)?((?:;[^,]*)?),(.*)$/is.exec(String(s || ""));
  if (!m) return null;
  const meta = (m[2] || "").toLowerCase();
  let buf;
  try {
    if (meta.includes(";base64")) buf = Buffer.from(m[3].replace(/\s+/g, ""), "base64");
    else buf = Buffer.from(decodeURIComponent(m[3]), "utf8");
  } catch {
    return null;
  }
  const ext = sniffImage(buf);
  if (!ext) return null;
  return { buffer: buf, ext };
}

function finalizeImage(buf, source, origExt) {
  const sniffed = origExt || sniffImage(buf);
  if (!sniffed) return null;
  let out = buf;
  let ext = sniffed;
  let converted = false;
  if (sniffed === "ico") {
    try {
      const png = icoToPng(buf);
      out = png.buffer;
      ext = "png";
      converted = true;
    } catch {
      // 无法转换时保留原始 ico 文件
    }
  }
  return { status: "ok", buffer: out, ext, source, converted, origExt: sniffed };
}

/* ---------- 抓取单个站点 ---------- */

function pageUrlFor(site, mode) {
  if (mode === "url") return site.url || site.intranet;
  return site.intranet || site.url;
}

async function resolveSiteIcon(site, opts) {
  const icon = (site.icon || "").trim();
  if (/^data:image\//i.test(icon)) {
    if (!opts.all) return { status: "skipped", reason: "已有上传图标" };
    const data = decodeDataUrl(icon);
    if (data) {
      const fin = finalizeImage(data.buffer, "data:icon", data.ext);
      if (fin) {
        fin.from = "已上传图标（内嵌图片）";
        return fin;
      }
    }
  }

  const pageUrl = pageUrlFor(site, opts.page);
  const candidates = [];
  const add = (u, from) => {
    if (!u) return;
    if (/^data:/i.test(u)) {
      if (!candidates.some((c) => c.url === u)) candidates.push({ url: u, from });
      return;
    }
    let abs;
    try {
      abs = new URL(u, pageUrl).href;
    } catch {
      return;
    }
    if (/^https?:\/\//i.test(abs) && !candidates.some((c) => c.url === abs)) candidates.push({ url: abs, from });
  };

  if (/^https?:\/\//i.test(icon)) add(icon, "自定义图标");

  const notes = [];
  // 1. 打开站点页面，解析 <link rel="icon">
  try {
    const res = await fetchWithTimeout(pageUrl, {
      timeout: opts.timeout,
      headers: Object.assign({}, opts.headers, {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      }),
    });
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (/^image\//.test(ct)) {
      if (!res.ok) {
        notes.push("页面 HTTP " + res.status);
        try { await res.body.cancel(); } catch {}
      } else {
        const buf = await readBody(res, LIMITS.image);
        const ext = sniffImage(buf);
        if (ext) {
          const fin = finalizeImage(buf, pageUrl, ext);
          if (fin) {
            fin.from = "站点地址直接返回图片";
            return fin;
          }
        }
        notes.push("站点地址返回的内容不是可识别图片");
      }
    } else if (res.ok) {
      const buf = await readBody(res, LIMITS.html);
      const html = buf.toString("utf8");
      parseIconLinks(html, res.url || pageUrl).forEach((u) => add(u, "页面图标"));
    } else {
      try { await res.body.cancel(); } catch {}
      notes.push("页面 HTTP " + res.status);
    }
  } catch (e) {
    notes.push("页面：" + describeError(e));
  }

  // 2. 根目录兜底（用原始地址的域名，避免登录跳转后取到别的站点图标）
  const origin = originOf(pageUrl);
  if (origin) {
    add(origin + "/favicon.ico", "站点根目录");
    add(origin + "/apple-touch-icon.png", "站点根目录");
  }

  const errors = [];
  for (const cand of candidates) {
    if (/^data:/i.test(cand.url)) {
      const data = decodeDataUrl(cand.url);
      if (data) {
        const fin = finalizeImage(data.buffer, cand.url, data.ext);
        if (fin) {
          fin.from = cand.from;
          return fin;
        }
      }
      errors.push(cand.from + " → 内嵌图片无法识别");
      continue;
    }
    try {
      const res = await fetchWithTimeout(cand.url, {
        timeout: opts.timeout,
        headers: Object.assign({}, opts.headers, {
          Accept: "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
        }),
      });
      if (!res.ok) {
        try { await res.body.cancel(); } catch {}
        errors.push(cand.url + " → HTTP " + res.status);
        continue;
      }
      const buf = await readBody(res, LIMITS.image);
      const ext = sniffImage(buf);
      if (!ext) {
        errors.push(cand.url + " → 不是可识别图片");
        continue;
      }
      const fin = finalizeImage(buf, cand.url, ext);
      if (!fin) continue;
      fin.from = cand.from;
      return fin;
    } catch (e) {
      errors.push(cand.url + " → " + describeError(e));
    }
  }

  const detail = notes.concat(errors).slice(0, 4);
  return { status: "failed", error: detail.join("；") || "未找到可用图标", source: pageUrl };
}

/* ---------- ICO → PNG（纯 JS，无依赖） ---------- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    PNG_SIG,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function dibToPng(buf, base, entryW, entryH) {
  const headerSize = buf.readUInt32LE(base);
  const width = buf.readInt32LE(base + 4);
  const rawHeight = buf.readInt32LE(base + 8);
  const bitCount = buf.readUInt16LE(base + 14);
  const compression = buf.readUInt32LE(base + 16);
  const colorsUsed = buf.readUInt32LE(base + 32);
  if (width <= 0 || width > 2048) throw new Error("BMP 宽度异常");
  if (![1, 4, 8, 16, 24, 32].includes(bitCount)) throw new Error("不支持的 BMP 位深");
  if (compression !== 0 && compression !== 3) throw new Error("不支持的 BMP 压缩");
  const topDown = rawHeight < 0;
  let height = Math.abs(rawHeight) >> 1;
  if (!height) height = Math.abs(rawHeight) || entryH || entryW || 0;
  if (height <= 0 || height > 2048) throw new Error("BMP 高度异常");

  const paletteCount = bitCount <= 8 ? colorsUsed || 1 << bitCount : colorsUsed;
  const paletteStart = base + headerSize;
  const palette = [];
  for (let i = 0; i < paletteCount; i++) {
    const p = paletteStart + i * 4;
    if (p + 4 > buf.length) break;
    palette.push([buf[p + 2], buf[p + 1], buf[p]]);
  }
  const xorStart = paletteStart + paletteCount * 4;
  const xorStride = Math.floor((bitCount * width + 31) / 32) * 4;
  const andStart = xorStart + xorStride * height;
  const andStride = Math.floor((width + 31) / 32) * 4;
  if (xorStart + xorStride * height > buf.length) throw new Error("BMP 数据不完整");

  let useAlpha = false;
  if (bitCount === 32) {
    for (let row = 0; row < height && !useAlpha; row++) {
      const rs = xorStart + row * xorStride;
      for (let x = 0; x < width; x++) {
        if (buf[rs + x * 4 + 3] !== 0) {
          useAlpha = true;
          break;
        }
      }
    }
  }

  const rgba = Buffer.alloc(width * height * 4);
  const maxIndex = (1 << bitCount) - 1;
  for (let y = 0; y < height; y++) {
    const srcRow = xorStart + (topDown ? y : height - 1 - y) * xorStride;
    const maskRow = andStart + (topDown ? y : height - 1 - y) * andStride;
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0, a = 255;
      if (bitCount === 32) {
        const p = srcRow + x * 4;
        b = buf[p];
        g = buf[p + 1];
        r = buf[p + 2];
        a = useAlpha ? buf[p + 3] : 255;
      } else if (bitCount === 24) {
        const p = srcRow + x * 3;
        b = buf[p];
        g = buf[p + 1];
        r = buf[p + 2];
      } else if (bitCount === 16) {
        const v = buf.readUInt16LE(srcRow + x * 2);
        r = ((v >> 10) & 31) * 255 / 31;
        g = ((v >> 5) & 31) * 255 / 31;
        b = (v & 31) * 255 / 31;
      } else {
        const bitPos = x * bitCount;
        const byte = buf[srcRow + (bitPos >> 3)];
        const shift = 8 - bitCount - (bitPos & 7);
        const idx = (byte >> shift) & maxIndex;
        const c = palette[idx] || [0, 0, 0];
        r = c[0];
        g = c[1];
        b = c[2];
      }
      if (!useAlpha) {
        const mp = maskRow + (x >> 3);
        if (mp < buf.length && (buf[mp] >> (7 - (x & 7))) & 1) a = 0;
      }
      const dst = (y * width + x) * 4;
      rgba[dst] = r;
      rgba[dst + 1] = g;
      rgba[dst + 2] = b;
      rgba[dst + 3] = a;
    }
  }
  return { buffer: encodePng(width, height, rgba), width, height };
}

function icoToPng(buf) {
  if (buf.length < 6 || buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) throw new Error("不是 ICO 文件");
  const count = buf.readUInt16LE(4);
  const entries = [];
  for (let i = 0; i < count; i++) {
    const off = 6 + i * 16;
    if (off + 16 > buf.length) break;
    const width = buf[off] || 256;
    const height = buf[off + 1] || 256;
    const bitCount = buf.readUInt16LE(off + 6);
    const bytes = buf.readUInt32LE(off + 8);
    const offset = buf.readUInt32LE(off + 12);
    if (bytes <= 0 || offset + bytes > buf.length) continue;
    entries.push({ width, height, bitCount, bytes, offset });
  }
  if (!entries.length) throw new Error("ICO 中没有图像数据");

  // 优先使用内嵌 PNG（尺寸最大者）
  const pngEntries = entries
    .filter((e) => isPng(buf, e.offset))
    .sort((a, b) => b.width * b.height - a.width * a.height);
  if (pngEntries.length) {
    const e = pngEntries[0];
    return {
      buffer: Buffer.from(buf.subarray(e.offset, e.offset + e.bytes)),
      width: buf.readUInt32BE(e.offset + 16),
      height: buf.readUInt32BE(e.offset + 20),
    };
  }

  // 否则解码 BMP DIB（尺寸最大、位深最高者优先）
  const dibEntries = entries
    .filter((e) => e.offset + 40 <= buf.length && buf.readUInt32LE(e.offset) >= 40)
    .sort((a, b) => b.width * b.height - a.width * a.height || b.bitCount - a.bitCount);
  let lastErr = null;
  for (const e of dibEntries) {
    try {
      return dibToPng(buf, e.offset, e.width, e.height);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("ICO 内没有可转换的图像");
}

/* ---------- 保存与输出 ---------- */

function safeName(s) {
  return (
    String(s || "icon")
      .normalize("NFC")
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^\.+|\.+$/g, "")
      .slice(0, 36)
      .trim() || "icon"
  );
}

function fmtBytes(n) {
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  return (n / 1024 / 1024).toFixed(2) + " MB";
}

function imageDimensions(buf, ext) {
  if (ext === "png" && buf.length >= 24) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (ext === "gif" && buf.length >= 10) {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  }
  return null;
}

function hostOf(u) {
  try {
    return new URL(u).host;
  } catch {
    return String(u || "");
  }
}

function originOf(u) {
  try {
    return new URL(u).origin;
  } catch {
    return "";
  }
}

function escHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildReportHtml(manifest) {
  const cards = manifest.results
    .map((r) => {
      const pathParts = [r.section, r.group].filter(Boolean).join(" / ");
      const meta = [
        r.file || "",
        r.width && r.height ? r.width + "×" + r.height : "",
        r.bytes ? fmtBytes(r.bytes) : "",
        r.converted ? "ICO 转 PNG" : "",
      ]
        .filter(Boolean)
        .join(" · ");
      if (r.status === "ok") {
        return `<article class="card ok">
  <div class="thumb"><img src="${encodeURIComponent(r.file)}" alt="${escHtml(r.title)}" loading="lazy"></div>
  <h2>${escHtml(r.title || hostOf(r.url))}</h2>
  <p class="meta">${escHtml(meta)}</p>
  <p class="sub">${escHtml(pathParts)}</p>
  <p class="file">${escHtml(r.file)}</p>
  <p class="src" title="${escHtml(r.source || "")}">来源：${escHtml(r.from || "")}</p>
</article>`;
      }
      const label = r.status === "skipped" ? "跳过" : "失败";
      const info = r.status === "skipped" ? r.reason || "" : r.error || "";
      return `<article class="card ${r.status}">
  <div class="thumb">${r.status === "skipped" ? "↷" : "✘"}</div>
  <h2>${escHtml(r.title || hostOf(r.url))}</h2>
  <p class="meta">${label}</p>
  <p class="sub">${escHtml(pathParts)}</p>
  <p class="err">${escHtml(info)}</p>
</article>`;
    })
    .join("\n");

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>图标抓取结果</title>
<style>
  :root { color-scheme: light dark; --bg: #f6f7f9; --panel: #fff; --text: #1f2328; --muted: #6b7280; --border: #e5e7eb; --ok: #15803d; --err: #b91c1c; }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #111418; --panel: #1b2027; --text: #e6e8eb; --muted: #9aa4b2; --border: #2c333d; --ok: #4ade80; --err: #f87171; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 28px 20px 48px; background: var(--bg); color: var(--text); font: 14px/1.5 -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif; }
  header { max-width: 1120px; margin: 0 auto 20px; }
  h1 { margin: 0 0 6px; font-size: 22px; }
  header p { margin: 0; color: var(--muted); }
  .grid { max-width: 1120px; margin: 0 auto; display: grid; gap: 14px; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); }
  .card { background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 14px; min-width: 0; }
  .thumb { height: 72px; display: flex; align-items: center; justify-content: center; margin-bottom: 10px; background: rgba(127,127,127,.08); border-radius: 8px; font-size: 26px; color: var(--muted); }
  .thumb img { width: 64px; height: 64px; object-fit: contain; display: block; image-rendering: pixelated; }
  .card h2 { margin: 0 0 4px; font-size: 15px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .card p { margin: 0; font-size: 12px; color: var(--muted); overflow-wrap: anywhere; }
  .card .file { margin-top: 4px; color: var(--text); font-family: ui-monospace, Consolas, monospace; }
  .card.ok .meta { color: var(--ok); }
  .card.failed .meta, .card.failed .err { color: var(--err); }
  .card .err { margin-top: 6px; }
</style>
</head>
<body>
<header>
  <h1>图标抓取结果</h1>
  <p>成功 ${manifest.summary.ok} · 跳过 ${manifest.summary.skipped} · 失败 ${manifest.summary.failed} ｜ 生成时间 ${escHtml(manifest.generatedAt)}</p>
  <p>在后台编辑对应站点，点击图标旁的「上传」按钮，选择卡片底部文件名对应的图片即可。</p>
</header>
<main class="grid">
${cards}
</main>
</body>
</html>
`;
}

async function mapPool(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  async function run() {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await worker(items[i], i);
    }
  }
  const n = Math.max(1, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: n }, run));
  return results;
}

/* ---------- 主流程 ---------- */

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(usage());
    return;
  }
  if (opts.insecure) process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  opts.headers = buildHeaders(opts);
  const { sites, source } = await loadSites(opts);
  const outDir = path.resolve(opts.out);
  await fs.mkdir(outDir, { recursive: true });

  console.log("数据来源：" + (source || "命令行传入的网址"));
  console.log("共 " + sites.length + " 个站点，开始抓取（并发 " + opts.concurrency + "）…\n");

  const outcomes = await mapPool(sites, opts.concurrency, (site) => resolveSiteIcon(site, opts));
  const results = [];
  const filesToWrite = [];
  for (let i = 0; i < sites.length; i++) {
    const site = sites[i];
    const r = outcomes[i];
    const entry = {
      index: i + 1,
      section: site.section,
      group: site.group,
      title: site.title || hostOf(site.url),
      url: site.url,
      intranet: site.intranet,
      pageUrl: pageUrlFor(site, opts.page),
      status: r.status,
    };
    if (r.status === "ok") {
      const num = String(i + 1).padStart(2, "0");
      const file = num + "-" + safeName(entry.title || hostOf(site.url)) + "." + r.ext;
      entry.file = file;
      entry.ext = r.ext;
      entry.bytes = r.buffer.length;
      entry.source = r.source || "";
      entry.from = r.from || "";
      entry.converted = !!r.converted;
      entry.origExt = r.origExt || "";
      const dim = imageDimensions(r.buffer, r.ext);
      if (dim) {
        entry.width = dim.width;
        entry.height = dim.height;
      }
      filesToWrite.push({ file, buffer: r.buffer });
    } else if (r.status === "skipped") {
      entry.reason = r.reason || "";
    } else {
      entry.error = r.error || "未知错误";
    }
    results.push(entry);
  }

  for (const item of filesToWrite) {
    await fs.writeFile(path.join(outDir, item.file), item.buffer);
  }

  const summary = {
    ok: results.filter((r) => r.status === "ok").length,
    skipped: results.filter((r) => r.status === "skipped").length,
    failed: results.filter((r) => r.status === "failed").length,
  };
  const manifest = {
    generatedAt: new Date().toISOString(),
    source,
    options: { page: opts.page, all: opts.all },
    summary,
    results,
  };
  await fs.writeFile(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  await fs.writeFile(path.join(outDir, "report.html"), buildReportHtml(manifest));

  for (const r of results) {
    const num = String(r.index).padStart(2, " ");
    const title = (r.title || "").slice(0, 22);
    if (r.status === "ok") {
      const meta = [r.width && r.height ? r.width + "×" + r.height : "", fmtBytes(r.bytes), r.converted ? "ICO→PNG" : ""]
        .filter(Boolean)
        .join("，");
      console.log("  " + num + ". [成功] " + pad(title, 24) + " → " + r.file + "（" + meta + "）");
    } else if (r.status === "skipped") {
      console.log("  " + num + ". [跳过] " + pad(title, 24) + " " + r.reason);
    } else {
      console.log("  " + num + ". [失败] " + pad(title, 24) + " " + r.error);
    }
  }

  console.log("\n完成：成功 " + summary.ok + " · 跳过 " + summary.skipped + " · 失败 " + summary.failed);
  console.log("输出目录：" + outDir);
  console.log("预览页面：" + path.join(outDir, "report.html"));
  console.log("接着在后台编辑对应站点，点击图标旁的「上传」选择同名图片即可。");
}

function pad(s, len) {
  s = String(s || "");
  // 中文按 2 个宽度估算，避免终端对不齐
  let w = 0;
  for (const ch of s) w += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1;
  return s + " ".repeat(Math.max(1, len - w));
}

main().catch((e) => {
  console.error("错误：" + (e && e.message ? e.message : e));
  process.exitCode = 1;
});
