// Utilitários HTTP independentes do runtime (funcionam na Vercel e no servidor local).
import { createHash } from 'node:crypto';

export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export function sendJson(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (!res.hasHeader('Cache-Control')) res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(body);
}

export function sendNoContent(res, status = 204) {
  res.statusCode = status;
  res.end();
}

const MAX_BODY_BYTES = 3 * 1024 * 1024; // imagem comprimida (≤1.5MB) em Base64 + campos

/** Lê o corpo JSON. Na Vercel o corpo já vem parseado em req.body; localmente lemos o stream. */
export async function readJson(req) {
  const type = String(req.headers['content-type'] || '').toLowerCase();
  if (!type.startsWith('application/json')) {
    throw new HttpError(415, 'Envie os dados em JSON.');
  }

  let parsed;
  let fromRuntime = false;
  try {
    if (req.body !== undefined) {
      fromRuntime = true;
      parsed = req.body;
    }
  } catch {
    throw new HttpError(400, 'JSON inválido.');
  }

  if (fromRuntime) {
    if (typeof parsed === 'string' || Buffer.isBuffer(parsed)) {
      try { parsed = JSON.parse(parsed.toString()); } catch { throw new HttpError(400, 'JSON inválido.'); }
    }
  } else {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) throw new HttpError(413, 'Conteúdo muito grande.');
      chunks.push(chunk);
    }
    const raw = Buffer.concat(chunks).toString('utf8');
    if (!raw) parsed = {};
    else {
      try { parsed = JSON.parse(raw); } catch { throw new HttpError(400, 'JSON inválido.'); }
    }
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'Formato de dados inválido.');
  }
  return parsed;
}

export function parseCookies(req) {
  const header = req.headers.cookie;
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!name) continue;
    try { out[name] = decodeURIComponent(value); } catch { out[name] = value; }
  }
  return out;
}

export function serializeCookie(name, value, opts = {}) {
  let str = `${name}=${encodeURIComponent(value)}`;
  if (opts.maxAge !== undefined) str += `; Max-Age=${Math.floor(opts.maxAge)}`;
  if (opts.maxAge === 0) str += '; Expires=Thu, 01 Jan 1970 00:00:00 GMT';
  str += `; Path=${opts.path || '/'}`;
  if (opts.httpOnly) str += '; HttpOnly';
  if (opts.secure) str += '; Secure';
  if (opts.sameSite) str += `; SameSite=${opts.sameSite}`;
  return str;
}

export function getClientIp(req) {
  // Na Vercel, x-forwarded-for é definido pela plataforma (o primeiro IP é o do cliente).
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const real = String(req.headers['x-real-ip'] || '').trim();
  const ip = xff || real || req.socket?.remoteAddress || 'desconhecido';
  return ip.slice(0, 64);
}

export function getHost(req) {
  return String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
}

/** Cookies "Secure" sempre que estivermos em HTTPS (produção/preview da Vercel). */
export function isSecureRequest(req) {
  if (process.env.VERCEL === '1' || process.env.NODE_ENV === 'production') return true;
  return String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

export function etagFor(text) {
  return `W/"${hashShort(text)}"`;
}

function hashShort(text) {
  return createHash('sha1').update(text).digest('base64url').slice(0, 27);
}

/** Envia JSON público com ETag; responde 304 se o cliente já tiver a versão atual. */
export function sendCacheableJson(req, res, data, cacheControl = 'public, max-age=0, must-revalidate') {
  const body = JSON.stringify(data);
  const etag = etagFor(body);
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', cacheControl);
  if (req.headers['if-none-match'] === etag) {
    res.statusCode = 304;
    return res.end();
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(body);
}
