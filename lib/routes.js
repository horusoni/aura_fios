// Handlers de todas as rotas /api. Públicas: somente leitura e dados necessários.
// Administrativas: exigem sessão válida (JWT em cookie HttpOnly) e proteção CSRF em escritas.
import { getDb, COLLECTIONS } from './db.js';
import {
  HttpError, sendJson, sendCacheableJson, readJson, getClientIp, parseCookies, etagFor,
} from './http.js';
import {
  requireAdmin, assertCsrf, signSession, sessionCookie, clearSessionCookie, verifyPassword,
  hashPassword, dummyHash, bootstrapAdminIfNeeded, normalizeUsername, validateNewPassword,
  SESSION_COOKIE,
} from './auth.js';
import { hit, peek, reset } from './ratelimit.js';
import { parseObjectId, assertAllowedKeys } from './validate.js';
import {
  parseProductInput, createProduct, updateProduct, deleteProduct, listProducts,
  toPublicProduct, toAdminProduct,
} from './products.js';
import { THEME_FIELDS, DEFAULT_COLORS, parseColors, withDefaults, buildThemeCss } from './theme.js';
import { MAX_IMAGE_BYTES, ALLOWED_IMAGE_TYPES } from './images.js';

const LOGIN_WINDOW = 15 * 60;
const LOGIN_MAX_FAILS_PER_USER = 5;
const LOGIN_MAX_FAILS_PER_IP = 10;
const ADMIN_WRITE_LIMIT = { limit: 300, windowSec: 5 * 60 };

/* ---------------- Públicas ---------------- */

async function publicProducts(req, res) {
  const db = await getDb();
  const products = await listProducts(db, { publishedOnly: true });
  sendCacheableJson(req, res, { products: products.map(toPublicProduct) });
}

async function loadColors(db) {
  const doc = await db.collection(COLLECTIONS.settings).findOne({ _id: 'theme' });
  return { colors: withDefaults(doc?.colors), updatedAt: doc?.updatedAt || null };
}

async function publicSettings(req, res) {
  const db = await getDb();
  const { colors } = await loadColors(db);
  sendCacheableJson(req, res, { colors });
}

/** Stylesheet com as cores salvas. Se o banco falhar, devolve CSS vazio (o site usa os padrões). */
async function publicTheme(req, res) {
  let css = '/* Aura Fios — cores padrão */\n';
  try {
    const db = await getDb();
    css = buildThemeCss((await loadColors(db)).colors);
  } catch (err) {
    console.error('[theme] usando cores padrão:', err.message);
  }
  const etag = etagFor(css);
  res.setHeader('Content-Type', 'text/css; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
  res.setHeader('ETag', etag);
  if (req.headers['if-none-match'] === etag) {
    res.statusCode = 304;
    return res.end();
  }
  res.statusCode = 200;
  res.end(css);
}

function sendImage(req, res, img, cacheControl) {
  const etag = `"${img._id}"`;
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('ETag', etag);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  if (req.headers['if-none-match'] === etag) {
    res.statusCode = 304;
    return res.end();
  }
  const buf = Buffer.from(img.data, 'base64');
  res.statusCode = 200;
  res.setHeader('Content-Type', img.mime);
  res.setHeader('Content-Length', buf.length);
  res.end(buf);
}

async function publicImage(req, res, { id }) {
  const imageId = parseObjectId(id, 'Imagem');
  const db = await getDb();
  const img = await db.collection(COLLECTIONS.images).findOne({ _id: imageId });
  if (!img) throw new HttpError(404, 'Imagem não encontrada.');
  // Só serve imagens vinculadas a produtos publicados.
  const owner = await db.collection(COLLECTIONS.products).findOne(
    { _id: img.productId, imageId: img._id, published: true },
    { projection: { _id: 1 } },
  );
  if (!owner) throw new HttpError(404, 'Imagem não encontrada.');
  // O ID muda sempre que a imagem é trocada, então o conteúdo de uma URL nunca muda.
  sendImage(req, res, img, 'public, max-age=31536000, immutable');
}

/* ---------------- Autenticação ---------------- */

async function login(req, res) {
  assertCsrf(req);
  const body = await readJson(req);
  assertAllowedKeys(body, ['username', 'password']);
  if (typeof body.username !== 'string' || typeof body.password !== 'string'
    || !body.username.trim() || !body.password || body.username.length > 100 || body.password.length > 200) {
    throw new HttpError(400, 'Informe usuário e senha.');
  }
  const username = normalizeUsername(body.username);
  const db = await getDb();
  const ip = getClientIp(req);
  const ipKey = `login-ip:${ip}`;
  const userKey = `login-user:${username}`;
  const ipLimit = { limit: LOGIN_MAX_FAILS_PER_IP, windowSec: LOGIN_WINDOW };
  const userLimit = { limit: LOGIN_MAX_FAILS_PER_USER, windowSec: LOGIN_WINDOW };

  const [ipState, userState] = await Promise.all([peek(db, ipKey, ipLimit), peek(db, userKey, userLimit)]);
  if (ipState.blocked || userState.blocked) {
    const retryAfter = Math.max(ipState.blocked ? ipState.retryAfter : 0, userState.blocked ? userState.retryAfter : 0);
    throw new HttpError(429, 'Muitas tentativas de login. Aguarde alguns minutos e tente novamente.', {
      headers: { 'Retry-After': String(retryAfter) },
    });
  }

  await bootstrapAdminIfNeeded(db);
  const admin = await db.collection(COLLECTIONS.admins).findOne({ username });
  const ok = admin
    ? await verifyPassword(body.password, admin.passwordHash)
    : (await verifyPassword(body.password, await dummyHash()), false);

  if (!ok) {
    await Promise.all([hit(db, ipKey, ipLimit), hit(db, userKey, userLimit)]);
    throw new HttpError(401, 'Usuário ou senha incorretos.');
  }

  await reset(db, userKey, userLimit);
  await db.collection(COLLECTIONS.admins).updateOne({ _id: admin._id }, { $set: { lastLoginAt: new Date() } });
  const { token, expiresAt } = await signSession(admin);
  res.setHeader('Set-Cookie', sessionCookie(req, token));
  sendJson(res, 200, { username: admin.username, expiresAt });
}

async function logout(req, res) {
  assertCsrf(req);
  // Revoga o token no servidor (incrementa tokenVersion) quando a sessão ainda é válida.
  if (parseCookies(req)[SESSION_COOKIE]) {
    try {
      const db = await getDb();
      const admin = await requireAdmin(req, db);
      await db.collection(COLLECTIONS.admins).updateOne({ _id: admin._id }, { $inc: { tokenVersion: 1 } });
    } catch (err) {
      if (!(err instanceof HttpError) || err.status !== 401) throw err;
    }
  }
  res.setHeader('Set-Cookie', clearSessionCookie(req));
  sendJson(res, 200, { ok: true });
}

async function me(req, res, _params, ctx) {
  sendJson(res, 200, { username: ctx.admin.username, expiresAt: ctx.admin.expiresAt });
}

async function changePassword(req, res, _params, ctx) {
  const body = await readJson(req);
  assertAllowedKeys(body, ['currentPassword', 'newPassword']);
  if (typeof body.currentPassword !== 'string' || !body.currentPassword) {
    throw new HttpError(400, 'Informe a senha atual.');
  }
  validateNewPassword(body.newPassword);
  const { db } = ctx;
  const userLimit = { limit: LOGIN_MAX_FAILS_PER_USER, windowSec: LOGIN_WINDOW };
  const key = `password-change:${ctx.admin._id}`;
  if ((await peek(db, key, userLimit)).blocked) {
    throw new HttpError(429, 'Muitas tentativas. Aguarde alguns minutos.');
  }
  const admin = await db.collection(COLLECTIONS.admins).findOne({ _id: ctx.admin._id });
  if (!(await verifyPassword(body.currentPassword, admin.passwordHash))) {
    await hit(db, key, userLimit);
    throw new HttpError(400, 'A senha atual está incorreta.');
  }
  const updated = await db.collection(COLLECTIONS.admins).findOneAndUpdate(
    { _id: admin._id },
    { $set: { passwordHash: await hashPassword(body.newPassword), updatedAt: new Date() }, $inc: { tokenVersion: 1 } },
    { returnDocument: 'after' },
  );
  // Outras sessões são encerradas; a atual recebe um novo token.
  const { token, expiresAt } = await signSession(updated);
  res.setHeader('Set-Cookie', sessionCookie(req, token));
  sendJson(res, 200, { ok: true, expiresAt });
}

/* ---------------- Produtos (admin) ---------------- */

async function adminListProducts(req, res, _p, { db }) {
  const products = await listProducts(db, { publishedOnly: false });
  sendJson(res, 200, {
    products: products.map(toAdminProduct),
    limits: { maxImageBytes: MAX_IMAGE_BYTES, imageTypes: ALLOWED_IMAGE_TYPES },
  });
}

async function adminGetProduct(req, res, { id }, { db }) {
  const product = await db.collection(COLLECTIONS.products).findOne({ _id: parseObjectId(id, 'Produto') });
  if (!product) throw new HttpError(404, 'Produto não encontrado.');
  sendJson(res, 200, { product: toAdminProduct(product) });
}

async function adminCreateProduct(req, res, _p, { db, admin }) {
  const input = parseProductInput(await readJson(req), { partial: false });
  const product = await createProduct(db, input, admin.username);
  sendJson(res, 201, { product: toAdminProduct(product) });
}

async function adminUpdateProduct(req, res, { id }, { db, admin }) {
  const productId = parseObjectId(id, 'Produto');
  const input = parseProductInput(await readJson(req), { partial: true });
  const product = await updateProduct(db, productId, input, admin.username);
  sendJson(res, 200, { product: toAdminProduct(product) });
}

async function adminDeleteProduct(req, res, { id }, { db }) {
  await deleteProduct(db, parseObjectId(id, 'Produto'));
  sendJson(res, 200, { ok: true });
}

async function adminImage(req, res, { id }, { db }) {
  const img = await db.collection(COLLECTIONS.images).findOne({ _id: parseObjectId(id, 'Imagem') });
  if (!img) throw new HttpError(404, 'Imagem não encontrada.');
  sendImage(req, res, img, 'private, max-age=31536000, immutable');
}

/* ---------------- Personalização (admin) ---------------- */

async function adminGetSettings(req, res, _p, { db }) {
  const { colors, updatedAt } = await loadColors(db);
  sendJson(res, 200, {
    colors,
    defaults: DEFAULT_COLORS,
    fields: THEME_FIELDS.map(({ key, cssVar, group, label, description }) => ({ key, cssVar, group, label, description })),
    updatedAt,
  });
}

async function adminUpdateSettings(req, res, _p, { db, admin }) {
  const body = await readJson(req);
  assertAllowedKeys(body, ['colors']);
  const colors = parseColors(body.colors);
  const updatedAt = new Date();
  await db.collection(COLLECTIONS.settings).updateOne(
    { _id: 'theme' },
    { $set: { colors, updatedAt, updatedBy: admin.username } },
    { upsert: true },
  );
  sendJson(res, 200, { colors, updatedAt });
}

/* ---------------- Tabela de rotas ---------------- */

export const ROUTES = [
  { method: 'GET', path: 'public/products', handler: publicProducts },
  { method: 'GET', path: 'public/settings', handler: publicSettings },
  { method: 'GET', path: 'public/theme', handler: publicTheme },
  { method: 'GET', path: 'public/images/:id', handler: publicImage },

  { method: 'POST', path: 'admin/login', handler: login },
  { method: 'POST', path: 'admin/logout', handler: logout },
  { method: 'GET', path: 'admin/me', handler: me, auth: true },
  { method: 'PUT', path: 'admin/password', handler: changePassword, auth: true },

  { method: 'GET', path: 'admin/products', handler: adminListProducts, auth: true },
  { method: 'POST', path: 'admin/products', handler: adminCreateProduct, auth: true },
  { method: 'GET', path: 'admin/products/:id', handler: adminGetProduct, auth: true },
  { method: 'PUT', path: 'admin/products/:id', handler: adminUpdateProduct, auth: true },
  { method: 'DELETE', path: 'admin/products/:id', handler: adminDeleteProduct, auth: true },
  { method: 'GET', path: 'admin/images/:id', handler: adminImage, auth: true },

  { method: 'GET', path: 'admin/settings', handler: adminGetSettings, auth: true },
  { method: 'PUT', path: 'admin/settings', handler: adminUpdateSettings, auth: true },
];

export { ADMIN_WRITE_LIMIT };
