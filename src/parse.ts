/**
 * 宽容 JSON 解析。
 *
 * 生态里真实存在的脏数据（参考 tvbox-hub / tvbox-ysc-config 的实测结论）：
 *   - BOM 头、多余空白
 *   - 字段后带 `//` 或 `/* *\/` 注释
 *   - 尾逗号
 *   - 字符串里未转义的控制字符
 *   - 多个 JSON 拼接在一起（只取第一段）
 *   - 整体 Base64 编码
 *   - 返回 HTML 挑战页而不是 JSON
 *
 * 注释剥离用状态机而不是正则，避免误伤 URL 里的 `//`（https://...）和字符串内容。
 */

export class ParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ParseError';
  }
}

interface ScanOptions {
  stripComments?: boolean;
  stripTrailingCommas?: boolean;
}

export function scanJson(text: string, opts: ScanOptions): string {
  let out = '';
  let i = 0;
  const n = text.length;
  let inString = false;

  while (i < n) {
    const ch = text[i]!;

    if (inString) {
      if (ch === '\\') {
        out += ch + (text[i + 1] ?? '');
        i += 2;
        continue;
      }
      out += ch;
      if (ch === '"') inString = false;
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }

    if (opts.stripComments && ch === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') i += 1;
      continue;
    }

    if (opts.stripComments && ch === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }

    if (opts.stripTrailingCommas && ch === ',') {
      let j = i + 1;
      while (j < n && /\s/.test(text[j]!)) j += 1;
      if (text[j] === '}' || text[j] === ']') {
        i += 1;
        continue;
      }
    }

    out += ch;
    i += 1;
  }

  return out;
}

/** 从一段可能夹带垃圾的文本里截出第一个完整的 JSON 对象/数组 */
function extractFirstJson(text: string): string | null {
  const start = text.search(/[{[]/);
  if (start < 0) return null;
  const open = text[start]!;
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;

  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inString) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function looksBase64(text: string): boolean {
  const compact = text.replace(/\s+/g, '');
  if (compact.length < 16) return false;
  if (!/^[A-Za-z0-9+/=_-]+$/.test(compact)) return false;
  return !/^[{[]/.test(compact);
}

/**
 * 字符串内部的裸控制字符（换行 / 回车 / 制表符 / 其它）按 JSON 规则转义。
 *
 * 真实案例：`"优\n酷"` 这种在字符串里直接换行的写法（用编辑器手改配置造成的），
 * JSON.parse 会报 Bad control character；直接替换成空格会毁掉词，必须转义成 \n。
 * 字符串外部的空白是结构空白，必须原样保留，否则会破坏文档结构。
 */
export function escapeControlInStrings(text: string): string {
  let out = '';
  let i = 0;
  let inString = false;

  while (i < text.length) {
    const ch = text[i]!;
    const code = ch.charCodeAt(0);

    if (inString) {
      if (ch === '\\') {
        out += ch + (text[i + 1] ?? '');
        i += 2;
        continue;
      }
      if (ch === '"') {
        inString = false;
        out += ch;
        i += 1;
        continue;
      }
      if (code < 0x20) {
        if (ch === '\n') out += '\\n';
        else if (ch === '\r') out += '\\r';
        else if (ch === '\t') out += '\\t';
        else out += '\\u' + code.toString(16).padStart(4, '0');
        i += 1;
        continue;
      }
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '"') inString = true;
    out += ch;
    i += 1;
  }

  return out;
}

/** 解析配置响应体：字符串或 Buffer 都可以 */
export function parseJsonLenient(input: string | Uint8Array): unknown {
  let text =
    typeof input === 'string' ? input : new TextDecoder('utf-8').decode(input);

  text = text.replace(/^\uFEFF/, '').trim();

  if (!text) throw new ParseError('响应内容为空');
  if (text.startsWith('<')) {
    throw new ParseError('返回的是 HTML 页面而不是 JSON（源码可能被反爬拦截或需要验证）');
  }

  if (looksBase64(text)) {
    try {
      const decoded = Buffer.from(text.replace(/\s+/g, ''), 'base64').toString('utf-8');
      if (/^[{[]/.test(decoded.trim())) text = decoded.trim();
    } catch {
      /* 不是 base64 就按原文继续 */
    }
  }

  const cleaned = scanJson(scanJson(text, { stripComments: true }), {
    stripTrailingCommas: true,
  });

  const attempts: string[] = [cleaned];

  // 字符串里的裸换行/制表符：只在首次失败后转义，避免破坏正常内容
  const escaped = escapeControlInStrings(cleaned);
  if (escaped !== cleaned) attempts.push(escaped);

  for (const candidate of attempts) {
    try {
      return JSON.parse(candidate);
    } catch {
      /* 继续尝试下一种 */
    }
  }

  // 多段 JSON 拼接 / 前后带说明文字
  for (const candidate of attempts) {
    const sliced = extractFirstJson(candidate);
    if (!sliced) continue;
    try {
      return JSON.parse(sliced);
    } catch {
      /* 继续 */
    }
  }

  throw new ParseError(`无法解析为 JSON（前 120 字符：${text.slice(0, 120)}）`);
}
