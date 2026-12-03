// Função serverless única da Vercel para todas as rotas /api/* (ver rewrite em vercel.json).
// Uma só função mantém a instância "quente" para o site inteiro e respeita o limite de funções do plano Hobby.
import { getDb } from '../lib/db.js';
import { HttpError, sendJson, getClientIp } from '../lib/http.js';
import { requireAdmin, assertCsrf } from '../lib/auth.js';
import { hit } from '../lib/ratelimit.js';
import { ROUTES, ADMIN_WRITE_LIMIT } from '../lib/routes.js';

console.log(process.env)
const compiled = ROUTES.map((r) => {
  const names = [];
  const pattern = r.path.split('/').map((seg) => {
    if (seg.startsWith(':')) { names.push(seg.slice(1)); return '([^/]+)'; }
    return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).join('/');
  return { ...r, regex: new RegExp(`^${pattern}$`), names };
});

function resolvePath(req) {
  // Via rewrite da Vercel o caminho chega em ?__path=...; localmente lemos a própria URL.
  const url = new URL(req.url, 'http://localhost');
  let path = url.searchParams.get('__path');
  if (path === null) path = url.pathname.replace(/^\/api\/?/, '');
  return path.replace(/^\/+|\/+$/g, '');
}

function match(method, path) {
  const allowed = [];
  for (const route of compiled) {
    const m = route.regex.exec(path);
    if (!m) continue;
    if (route.method !== method && !(method === 'HEAD' && route.method === 'GET')) {
      allowed.push(route.method);
      continue;
    }
    const params = {};
    route.names.forEach((n, i) => { params[n] = decodeURIComponent(m[i + 1]); });
    return { route, params };
  }
  return { allowed };
}

export default async function handler(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Robots-Tag', 'noindex');
  try {
    const method = (req.method || 'GET').toUpperCase();
    const path = resolvePath(req);

    // Sem cabeçalhos CORS: a API só atende o próprio domínio.
    if (method === 'OPTIONS') {
      res.statusCode = 204;
      res.setHeader('Allow', 'GET, POST, PUT, DELETE');
      return res.end();
    }

    const found = match(method, path);
    if (!found.route) {
      if (found.allowed?.length) {
        throw new HttpError(405, 'Método não permitido.', { headers: { Allow: [...new Set(found.allowed)].join(', ') } });
      }
      throw new HttpError(404, 'Rota não encontrada.');
    }

    const { route, params } = found;
    const ctx = {};
    if (route.auth) {
      const isWrite = method !== 'GET' && method !== 'HEAD';
      if (isWrite) assertCsrf(req);
      ctx.db = await getDb();
      ctx.admin = await requireAdmin(req, ctx.db);
      if (isWrite) {
        const rl = await hit(ctx.db, `admin-write:${getClientIp(req)}`, ADMIN_WRITE_LIMIT);
        if (!rl.allowed) {
          throw new HttpError(429, 'Muitas alterações em pouco tempo. Aguarde um instante.', {
            headers: { 'Retry-After': String(rl.retryAfter) },
          });
        }
      }
    }
    await route.handler(req, res, params, ctx);
  } catch (err) {
    if (res.headersSent) {
      console.error('[api] erro após envio da resposta:', err);
      return res.end();
    }
    if (err instanceof HttpError) {
      // Respostas de erro não devem herdar cabeçalhos de cache/conteúdo de um handler.
      res.removeHeader('ETag');
      res.removeHeader('Cache-Control');
      return sendJson(res, err.status, {
        error: err.message,
        ...(err.extra.code ? { code: err.extra.code } : {}),
      }, err.extra.headers || {});
    }
    console.error('[api] erro inesperado:', err);
    const isDbError = /^Mongo/.test(err?.name || '');
    sendJson(res, isDbError ? 503 : 500, {
      error: isDbError ? 'Serviço temporariamente indisponível.' : 'Erro interno. Tente novamente.',
    });
  }
}
