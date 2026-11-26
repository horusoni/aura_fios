// Testes de integração: sobe o servidor local (mesmo handler usado na Vercel) contra um MongoDB real.
// Requer MongoDB acessível em TEST_MONGODB_URI (padrão mongodb://127.0.0.1:27017).
// O banco de teste (aura_fios_test) é apagado no início.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MongoClient } from 'mongodb';
import { priceToCents } from '../lib/validate.js';
import { parseColors, DEFAULT_COLORS } from '../lib/theme.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MONGO = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017';
const DB_NAME = 'aura_fios_test';
const PORT = 3000 + Math.floor(Math.random() * 2000) + 1000;
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN = { username: 'Gestora', password: 'uma-senha-bem-longa-42' };

const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const fakeWebp = () => {
  const buf = Buffer.alloc(64);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(56, 4);
  buf.write('WEBPVP8 ', 8, 'ascii');
  return `data:image/webp;base64,${buf.toString('base64')}`;
};

let server;
let mongo;
let cookie = '';
let ipCounter = 1;

const H = { 'Content-Type': 'application/json', 'X-Aura-Admin': '1' };

async function req(path, { method = 'GET', body, headers = {}, auth = true, raw = false } = {}) {
  const res = await fetch(BASE + path, {
    method,
    redirect: 'manual',
    headers: {
      ...(method !== 'GET' ? H : {}),
      ...(auth && cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
  });
  if (raw) return res;
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* não-JSON */ }
  return { status: res.status, headers: res.headers, json, text };
}

async function login(username = ADMIN.username, password = ADMIN.password, ip) {
  return req('/api/admin/login', {
    method: 'POST', body: { username, password }, auth: false,
    headers: { 'X-Forwarded-For': ip || `10.0.0.${ipCounter++}` },
  });
}

before(async () => {
  mongo = await new MongoClient(MONGO).connect();
  await mongo.db(DB_NAME).dropDatabase();

  server = spawn(process.execPath, ['scripts/dev-server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      AURA_SKIP_DOTENV: '1',
      MONGODB_URI: MONGO,
      MONGODB_DB: DB_NAME,
      JWT_SECRET: 'teste-'.repeat(10),
      ADMIN_USER: ADMIN.username,
      ADMIN_PASSWORD: ADMIN.password,
      PORT: String(PORT),
      NODE_ENV: 'test',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stderr.on('data', (d) => { if (process.env.DEBUG_SERVER) process.stderr.write(d); });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('servidor não iniciou')), 15000);
    server.stdout.on('data', (d) => { if (String(d).includes('rodando')) { clearTimeout(timer); resolve(); } });
    server.on('exit', (code) => reject(new Error(`servidor saiu com código ${code}`)));
  });
});

after(async () => {
  server?.kill();
  await mongo?.close();
});

/* ------------------------------------------------------------------ */

describe('validação de preço (formato brasileiro)', () => {
  const casos = [
    ['89,99', 8999], ['R$ 89,99', 8999], ['89.99', 8999], ['89', 8900], ['89,9', 8990],
    ['1.234,56', 123456], ['1,234.56', 123456], ['1.234', 123400], ['R$ 1.000,00', 100000], [74.99, 7499],
    ['', null], ['abc', null], ['89,999', null], ['1,2,3', null], ['-5', null], ['12.34,5', null], ['1e3', null],
  ];
  for (const [entrada, esperado] of casos) {
    test(`${JSON.stringify(entrada)} → ${esperado}`, () => assert.equal(priceToCents(entrada), esperado));
  }
});

describe('validação de cores', () => {
  test('aceita HEX curto e normaliza', () => {
    const c = parseColors({ ...DEFAULT_COLORS, principal: 'abc' });
    assert.equal(c.principal, '#AABBCC');
  });
  test('rejeita valor inválido e chave desconhecida', () => {
    assert.throws(() => parseColors({ ...DEFAULT_COLORS, principal: 'red; background:url(x)' }));
    assert.throws(() => parseColors({ ...DEFAULT_COLORS, $where: '#000000' }));
  });
});

describe('API pública', () => {
  test('lista de produtos vazia, com ETag e revalidação 304', async () => {
    const r = await req('/api/public/products', { auth: false });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { products: [] });
    const etag = r.headers.get('etag');
    assert.ok(etag);
    const r2 = await req('/api/public/products', { auth: false, headers: { 'If-None-Match': etag } });
    assert.equal(r2.status, 304);
  });

  test('tema em CSS com cores padrão', async () => {
    const r = await req('/api/public/theme', { auth: false });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/css/);
    assert.match(r.text, /--cor-principal: #A2CFFF;/);
  });

  test('configurações públicas não expõem dados administrativos', async () => {
    const r = await req('/api/public/settings', { auth: false });
    assert.deepEqual(Object.keys(r.json), ['colors']);
  });

  test('rota inexistente → 404 e método errado → 405', async () => {
    assert.equal((await req('/api/public/nada', { auth: false })).status, 404);
    const r = await req('/api/public/products', { method: 'DELETE', auth: false });
    assert.equal(r.status, 405);
  });

  test('imagem com ID inválido → 400; inexistente → 404', async () => {
    assert.equal((await req('/api/public/images/xyz', { auth: false })).status, 400);
    assert.equal((await req('/api/public/images/0123456789abcdef01234567', { auth: false })).status, 404);
  });
});

describe('autenticação', () => {
  test('rotas administrativas exigem sessão', async () => {
    for (const [method, path] of [['GET', '/api/admin/me'], ['GET', '/api/admin/products'], ['GET', '/api/admin/settings']]) {
      const r = await req(path, { method, auth: false });
      assert.equal(r.status, 401, path);
    }
    const r = await req('/api/admin/products', { method: 'POST', body: { name: 'x', price: '1' }, auth: false });
    assert.equal(r.status, 401);
  });

  test('token forjado/inválido é rejeitado', async () => {
    const r = await req('/api/admin/me', { auth: false, headers: { Cookie: 'aura_admin_session=eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.' } });
    assert.equal(r.status, 401);
  });

  test('login sem cabeçalho anti-CSRF é bloqueado', async () => {
    const r = await fetch(`${BASE}/api/admin/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ADMIN),
    });
    assert.equal(r.status, 403);
  });

  test('login com Origin de outro site é bloqueado', async () => {
    const r = await req('/api/admin/login', { method: 'POST', body: ADMIN, auth: false, headers: { Origin: 'https://evil.example' } });
    assert.equal(r.status, 403);
  });

  test('login com formulário (não JSON) é recusado', async () => {
    const r = await req('/api/admin/login', {
      method: 'POST', body: 'username=a&password=b', auth: false,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    assert.equal(r.status, 415);
  });

  test('tentativa de injeção NoSQL no login é rejeitada', async () => {
    const r = await req('/api/admin/login', { method: 'POST', body: { username: { $ne: null }, password: { $ne: null } }, auth: false });
    assert.equal(r.status, 400);
  });

  test('senha incorreta → 401 com mensagem genérica', async () => {
    const r = await login(ADMIN.username, 'errada-errada');
    assert.equal(r.status, 401);
    assert.equal(r.json.error, 'Usuário ou senha incorretos.');
    const r2 = await login('nao-existe', 'errada-errada');
    assert.equal(r2.json.error, r.json.error);
  });

  test('admin inicial criado uma única vez a partir das variáveis de ambiente, com hash', async () => {
    const r = await login();
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.username, 'gestora');
    const setCookie = r.headers.get('set-cookie');
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /SameSite=Strict/);
    assert.match(setCookie, /Path=\/api\/admin/);
    assert.match(setCookie, /Max-Age=28800/);
    cookie = setCookie.split(';')[0];
    assert.ok(!r.text.includes('eyJ'), 'token não deve aparecer no corpo');

    const admins = await mongo.db(DB_NAME).collection('admins').find().toArray();
    assert.equal(admins.length, 1);
    assert.match(admins[0].passwordHash, /^scrypt\$/);
    assert.ok(!JSON.stringify(admins[0]).includes(ADMIN.password));

    await login(); // segundo login não cria outro admin
    assert.equal(await mongo.db(DB_NAME).collection('admins').countDocuments(), 1);
  });

  test('GET /api/admin/me retorna a sessão', async () => {
    const r = await req('/api/admin/me');
    assert.equal(r.status, 200);
    assert.equal(r.json.username, 'gestora');
    assert.ok(r.json.expiresAt > Date.now());
  });

  test('escrita autenticada sem cabeçalho anti-CSRF é bloqueada', async () => {
    const r = await fetch(`${BASE}/api/admin/settings`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ colors: DEFAULT_COLORS }),
    });
    assert.equal(r.status, 403);
  });

  test('bloqueio após 5 tentativas falhas para o mesmo usuário', async () => {
    const ip = '10.9.9.9';
    for (let i = 0; i < 5; i++) assert.equal((await login('alvo', 'tentativa-errada', ip)).status, 401);
    const bloqueado = await login('alvo', 'tentativa-errada', '10.9.9.10');
    assert.equal(bloqueado.status, 429);
    assert.ok(Number(bloqueado.headers.get('retry-after')) > 0);
  });

  test('bloqueio por IP após 10 falhas', async () => {
    const ip = '10.8.8.8';
    for (let i = 0; i < 10; i++) await login(`user${i}`, 'tentativa-errada', ip);
    const r = await login(ADMIN.username, ADMIN.password, ip); // até a senha certa é bloqueada nesse IP
    assert.equal(r.status, 429);
  });
});

describe('produtos (admin)', () => {
  let id;
  let imageUrl;

  test('cadastro valida campos obrigatórios, preço e campos extras', async () => {
    assert.equal((await req('/api/admin/products', { method: 'POST', body: { price: '10' } })).status, 400);
    assert.equal((await req('/api/admin/products', { method: 'POST', body: { name: 'A', price: 'abc' } })).status, 400);
    assert.equal((await req('/api/admin/products', { method: 'POST', body: { name: 'A', price: '0' } })).status, 400);
    assert.equal((await req('/api/admin/products', { method: 'POST', body: { name: 'A', price: '1', $set: { x: 1 } } })).status, 400);
    assert.equal((await req('/api/admin/products', { method: 'POST', body: { name: { $gt: '' }, price: '1' } })).status, 400);
    assert.equal((await req('/api/admin/products', { method: 'POST', body: { name: 'x'.repeat(81), price: '1' } })).status, 400);
  });

  test('imagens inválidas são rejeitadas', async () => {
    const texto = `data:image/png;base64,${Buffer.from('não sou uma imagem').toString('base64')}`;
    let r = await req('/api/admin/products', { method: 'POST', body: { name: 'A', price: '1', image: texto } });
    assert.equal(r.status, 400);
    r = await req('/api/admin/products', { method: 'POST', body: { name: 'A', price: '1', image: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' } });
    assert.equal(r.status, 415);
    const grande = `data:image/jpeg;base64,${Buffer.alloc(1.6 * 1024 * 1024, 0xff).toString('base64')}`;
    r = await req('/api/admin/products', { method: 'POST', body: { name: 'A', price: '1', image: grande } });
    assert.equal(r.status, 413);
    assert.equal(await mongo.db(DB_NAME).collection('products').countDocuments(), 0);
  });

  test('cadastra produto com imagem em Base64 (documento separado)', async () => {
    const r = await req('/api/admin/products', {
      method: 'POST',
      body: { name: '  Rebecca  ', description: 'Cropped de crochê.', price: 'R$ 1.234,56', published: true, image: PNG_1PX },
    });
    assert.equal(r.status, 201, r.text);
    const p = r.json.product;
    id = p.id;
    assert.equal(p.name, 'Rebecca');
    assert.equal(p.price, 123456);
    assert.equal(p.priceFormatted, 'R$ 1.234,56');
    assert.match(p.image, /^\/api\/admin\/images\/[a-f0-9]{24}$/);

    const db = mongo.db(DB_NAME);
    const produto = await db.collection('products').findOne();
    assert.equal(produto.data, undefined, 'o Base64 não fica no documento do produto');
    const img = await db.collection('product_images').findOne({ _id: produto.imageId });
    assert.equal(img.mime, 'image/png');
    assert.equal(img.data, PNG_1PX.split(',')[1]);
  });

  test('site público mostra o produto e serve a imagem com cache imutável', async () => {
    const r = await req('/api/public/products', { auth: false });
    assert.equal(r.json.products.length, 1);
    const p = r.json.products[0];
    assert.deepEqual(Object.keys(p).sort(), ['description', 'id', 'image', 'name', 'price', 'priceFormatted']);
    imageUrl = p.image;
    const img = await req(imageUrl, { auth: false, raw: true });
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/png');
    assert.match(img.headers.get('cache-control'), /immutable/);
    const bytes = Buffer.from(await img.arrayBuffer());
    assert.equal(bytes.toString('base64'), PNG_1PX.split(',')[1]);
  });

  test('alteração de preço reflete no site sem cache antigo', async () => {
    const antes = await req('/api/public/products', { auth: false });
    const r = await req(`/api/admin/products/${id}`, { method: 'PUT', body: { price: '94,99' } });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.product.price, 9499);
    const depois = await req('/api/public/products', { auth: false, headers: { 'If-None-Match': antes.headers.get('etag') } });
    assert.equal(depois.status, 200, 'ETag antigo não pode gerar 304');
    assert.equal(depois.json.products[0].price, 9499);
    assert.equal(depois.json.products[0].priceFormatted, 'R$ 94,99');
  });

  test('substituir a imagem gera nova URL e apaga a antiga', async () => {
    const r = await req(`/api/admin/products/${id}`, { method: 'PUT', body: { image: fakeWebp() } });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.product.imageMime, 'image/webp');
    const pub = await req('/api/public/products', { auth: false });
    assert.notEqual(pub.json.products[0].image, imageUrl);
    assert.equal((await req(imageUrl, { auth: false })).status, 404);
    assert.equal(await mongo.db(DB_NAME).collection('product_images').countDocuments(), 1);
    imageUrl = pub.json.products[0].image;
  });

  test('produto oculto some do site e sua imagem deixa de ser pública', async () => {
    await req(`/api/admin/products/${id}`, { method: 'PUT', body: { published: false } });
    assert.equal((await req('/api/public/products', { auth: false })).json.products.length, 0);
    assert.equal((await req(imageUrl, { auth: false })).status, 404);
    const admin = await req(`/api/admin/images/${imageUrl.split('/').pop()}`, { raw: true });
    assert.equal(admin.status, 200, 'o painel continua vendo a imagem');
    await req(`/api/admin/products/${id}`, { method: 'PUT', body: { published: true } });
  });

  test('remover imagem', async () => {
    const r = await req(`/api/admin/products/${id}`, { method: 'PUT', body: { removeImage: true } });
    assert.equal(r.json.product.image, null);
    assert.equal(await mongo.db(DB_NAME).collection('product_images').countDocuments(), 0);
  });

  test('ID inválido → 400; inexistente → 404', async () => {
    assert.equal((await req('/api/admin/products/abc', { method: 'PUT', body: { price: '1' } })).status, 400);
    assert.equal((await req('/api/admin/products/{"$gt":""}', { method: 'DELETE' })).status, 400);
    assert.equal((await req('/api/admin/products/0123456789abcdef01234567', { method: 'PUT', body: { price: '1' } })).status, 404);
  });

  test('excluir remove produto e imagens', async () => {
    await req(`/api/admin/products/${id}`, { method: 'PUT', body: { image: PNG_1PX } });
    const r = await req(`/api/admin/products/${id}`, { method: 'DELETE' });
    assert.equal(r.status, 200);
    const db = mongo.db(DB_NAME);
    assert.equal(await db.collection('products').countDocuments(), 0);
    assert.equal(await db.collection('product_images').countDocuments(), 0);
  });
});

describe('personalização', () => {
  test('salva cores e o tema público reflete na hora', async () => {
    const before = await req('/api/public/theme', { auth: false });
    const colors = { ...DEFAULT_COLORS, principal: '#C0392B', fundo: '#fafafa' };
    const r = await req('/api/admin/settings', { method: 'PUT', body: { colors } });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.colors.fundo, '#FAFAFA');
    const after = await req('/api/public/theme', { auth: false, headers: { 'If-None-Match': before.headers.get('etag') } });
    assert.equal(after.status, 200);
    assert.match(after.text, /--cor-principal: #C0392B;/);
    assert.match(after.text, /--cor-fundo: #FAFAFA;/);
  });

  test('rejeita cor inválida (sem injeção de CSS)', async () => {
    const r = await req('/api/admin/settings', { method: 'PUT', body: { colors: { ...DEFAULT_COLORS, texto: '#000;}body{display:none' } } });
    assert.equal(r.status, 400);
  });

  test('GET admin/settings devolve campos, padrões e cores atuais', async () => {
    const r = await req('/api/admin/settings');
    assert.equal(r.json.fields.length, Object.keys(DEFAULT_COLORS).length);
    assert.equal(r.json.defaults.principal, '#A2CFFF');
    assert.equal(r.json.colors.principal, '#C0392B');
  });
});

describe('conta', () => {
  test('troca de senha exige a senha atual e invalida outras sessões', async () => {
    const outra = (await login()).headers.get('set-cookie').split(';')[0];
    let r = await req('/api/admin/password', { method: 'PUT', body: { currentPassword: 'errada', newPassword: 'nova-senha-123456' } });
    assert.equal(r.status, 400);
    r = await req('/api/admin/password', { method: 'PUT', body: { currentPassword: ADMIN.password, newPassword: 'curta' } });
    assert.equal(r.status, 400);
    r = await req('/api/admin/password', { method: 'PUT', body: { currentPassword: ADMIN.password, newPassword: 'nova-senha-123456' } });
    assert.equal(r.status, 200, r.text);
    cookie = r.headers.get('set-cookie').split(';')[0];
    assert.equal((await req('/api/admin/me')).status, 200, 'sessão atual continua válida');
    assert.equal((await req('/api/admin/me', { auth: false, headers: { Cookie: outra } })).status, 401, 'outra sessão foi encerrada');
    assert.equal((await login(ADMIN.username, 'nova-senha-123456')).status, 200);
  });

  test('logout revoga o token no servidor', async () => {
    const antigo = cookie;
    const r = await req('/api/admin/logout', { method: 'POST', body: {} });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('set-cookie'), /Max-Age=0/);
    const reuse = await req('/api/admin/me', { auth: false, headers: { Cookie: antigo } });
    assert.equal(reuse.status, 401, 'token roubado não funciona após logout');
  });
});

describe('arquivos e cabeçalhos (vercel.json)', () => {
  test('código-fonte do backend não é servido como arquivo estático', async () => {
    for (const p of ['/lib/db.js', '/scripts/seed.js', '/package.json', '/.env.example', '/tests/api.test.js']) {
      const r = await req(p, { auth: false, raw: true });
      assert.equal(r.status, 307, p);
    }
    assert.equal((await req('/.env', { auth: false, raw: true })).status, 404);
  });

  test('painel tem CSP restritiva e não é indexado', async () => {
    const r = await req('/admin/', { auth: false, raw: true });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
    assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.match(r.headers.get('x-robots-tag'), /noindex/);
    const html = await r.text();
    assert.ok(!/ADMIN_|JWT_SECRET|MONGODB/.test(html), 'nenhum segredo no HTML do painel');
  });

  test('site público continua no ar com o grid dinâmico e o tema', async () => {
    const r = await req('/', { auth: false });
    assert.equal(r.status, 200);
    assert.match(r.text, /id="gridColecao"/);
    assert.match(r.text, /href="\/api\/public\/theme"/);
  });
});
