// Servidor local que reproduz o comportamento da Vercel para desenvolvimento e testes:
// arquivos estáticos + rewrites/redirects/headers do vercel.json + função api/index.js.
// Uso: npm run dev   (lê o arquivo .env, se existir)
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
if (existsSync(join(ROOT, '.env')) && !process.env.AURA_SKIP_DOTENV) process.loadEnvFile(join(ROOT, '.env'));
console.log(process.env)
const config = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8'));
const { default: apiHandler } = await import(pathToFileURL(join(ROOT, 'api', 'index.js')).href);

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg', '.png': 'image/png',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.md': 'text/markdown',
};

// Converte a sintaxe de rota da Vercel (":param*", "(.*)") em RegExp.
function toRegex(source) {
  const pattern = source
    .split('(.*)').map((part) => part.replace(/[.+?^${}|[\]\\]/g, '\\$&')).join('(.*)')
    .replace(/\/:(\w+)\*/g, '(?:/(.*))?')
    .replace(/:(\w+)/g, '([^/]+)');
  return new RegExp(`^${pattern}$`);
}
const redirects = (config.redirects || []).map((r) => ({ ...r, re: toRegex(r.source) }));
const headerRules = (config.headers || []).map((h) => ({ ...h, re: toRegex(h.source) }));

async function resolveStatic(pathname) {
  const decoded = decodeURIComponent(pathname);
  const target = normalize(join(ROOT, decoded));
  if (!target.startsWith(ROOT) || decoded.split('/').some((s) => s.startsWith('.') && s.length > 1)) return null;
  for (const candidate of [target, join(target, 'index.html')]) {
    try {
      if ((await stat(candidate)).isFile()) return candidate;
    } catch { /* não existe */ }
  }
  return null;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const { pathname } = url;

  for (const rule of headerRules) {
    if (rule.re.test(pathname)) for (const h of rule.headers) res.setHeader(h.key, h.value);
  }
  for (const r of redirects) {
    if (r.re.test(pathname)) {
      res.writeHead(r.permanent ? 308 : 307, { Location: r.destination });
      return res.end();
    }
  }

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    try {
      return await apiHandler(req, res);
    } catch (err) {
      console.error(err);
      res.statusCode = 500;
      return res.end();
    }
  }

  const file = await resolveStatic(pathname);
  if (!file || file.startsWith(join(ROOT, 'node_modules') + sep)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('404 — não encontrado');
  }
  res.writeHead(200, { 'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream' });
  res.end(await readFile(file));
});

const port = Number(process.env.PORT) || 3000;
server.listen(port, () => {
  console.log(`Aura Fios rodando em http://localhost:${port}  (painel: http://localhost:${port}/admin)`);
});

export default server;
