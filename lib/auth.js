// Autenticação do administrador: hash scrypt, JWT (HS256) em cookie HttpOnly, CSRF e bootstrap.
import { scrypt as scryptCb, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { SignJWT, jwtVerify } from 'jose';
import { ObjectId } from 'mongodb';
import { COLLECTIONS } from './db.js';
import { HttpError, parseCookies, serializeCookie, isSecureRequest, getHost } from './http.js';

const scrypt = promisify(scryptCb);

export const SESSION_COOKIE = 'aura_admin_session';
export const SESSION_TTL_SECONDS = 8 * 60 * 60; // 8 horas
const COOKIE_PATH = '/api/admin';
const JWT_ISSUER = 'aura-fios';
const JWT_AUDIENCE = 'aura-fios-admin';
export const MIN_PASSWORD_LENGTH = 10;

// Parâmetros scrypt (N=2^15, r=8, p=1 ≈ 32 MB de memória por hash).
const SCRYPT = { N: 32768, r: 8, p: 1, keylen: 64, maxmem: 64 * 1024 * 1024 };

/* ---------------- Senhas ---------------- */

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password.normalize('NFKC'), salt, SCRYPT.keylen, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, keyB64] = parts;
  const expected = Buffer.from(keyB64, 'base64');
  const key = await scrypt(password.normalize('NFKC'), Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(N), r: Number(r), p: Number(p), maxmem: SCRYPT.maxmem,
  });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

// Hash fictício para equalizar o tempo de resposta quando o usuário não existe.
let dummyHashPromise;
export function dummyHash() {
  if (!dummyHashPromise) dummyHashPromise = hashPassword(randomBytes(16).toString('hex'));
  return dummyHashPromise;
}

export function validateNewPassword(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new HttpError(400, `A senha deve ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`);
  }
  if (password.length > 200) throw new HttpError(400, 'Senha muito longa.');
}

export function normalizeUsername(username) {
  return String(username || '').trim().toLowerCase();
}

/* ---------------- JWT ---------------- */

function getSecret() {
  const secret = process.env.JWT_SECRET || '';
  if (secret.length < 32) {
    console.error('[auth] JWT_SECRET ausente ou com menos de 32 caracteres.');
    throw new HttpError(503, 'Serviço temporariamente indisponível.');
  }
  return new TextEncoder().encode(secret);
}

export async function signSession(admin) {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + SESSION_TTL_SECONDS;
  const token = await new SignJWT({ usr: admin.username, tv: admin.tokenVersion || 0 })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(String(admin._id))
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setIssuedAt(now)
    .setExpirationTime(exp)
    .sign(getSecret());
  return { token, expiresAt: exp * 1000 };
}

export function sessionCookie(req, token) {
  return serializeCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isSecureRequest(req),
    sameSite: 'Strict',
    path: COOKIE_PATH,
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearSessionCookie(req) {
  return serializeCookie(SESSION_COOKIE, '', {
    httpOnly: true,
    secure: isSecureRequest(req),
    sameSite: 'Strict',
    path: COOKIE_PATH,
    maxAge: 0,
  });
}

/** Verifica o JWT do cookie e confirma no banco que o admin existe e o token não foi revogado. */
export async function requireAdmin(req, db) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) throw new HttpError(401, 'Sessão inválida ou expirada.', { code: 'unauthenticated' });

  let payload;
  try {
    ({ payload } = await jwtVerify(token, getSecret(), {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }));
  } catch (err) {
    if (err instanceof HttpError) throw err;
    const expired = err?.code === 'ERR_JWT_EXPIRED';
    throw new HttpError(401, expired ? 'Sua sessão expirou. Entre novamente.' : 'Sessão inválida ou expirada.', {
      code: expired ? 'session_expired' : 'unauthenticated',
    });
  }

  if (typeof payload.sub !== 'string' || !ObjectId.isValid(payload.sub)) {
    throw new HttpError(401, 'Sessão inválida ou expirada.', { code: 'unauthenticated' });
  }
  const admin = await db.collection(COLLECTIONS.admins).findOne(
    { _id: new ObjectId(payload.sub) },
    { projection: { username: 1, tokenVersion: 1 } },
  );
  if (!admin || (admin.tokenVersion || 0) !== payload.tv) {
    throw new HttpError(401, 'Sessão encerrada. Entre novamente.', { code: 'unauthenticated' });
  }
  return { ...admin, expiresAt: payload.exp * 1000 };
}

/* ---------------- CSRF ---------------- */

/**
 * Proteção CSRF para requisições que alteram dados:
 *  - cookie SameSite=Strict (o navegador não envia o cookie em requisições cross-site);
 *  - cabeçalho customizado obrigatório (formulários HTML não conseguem enviá-lo; fetch cross-site exige preflight CORS, que não autorizamos);
 *  - Origin/Referer, quando presentes, precisam ser do próprio host.
 */
export function assertCsrf(req) {
  if (req.headers['x-aura-admin'] !== '1') {
    throw new HttpError(403, 'Requisição não autorizada.');
  }
  const host = getHost(req);
  const origin = req.headers.origin || req.headers.referer;
  if (origin) {
    let originHost;
    try { originHost = new URL(origin).host.toLowerCase(); } catch { originHost = ''; }
    if (!host || originHost !== host) throw new HttpError(403, 'Origem não autorizada.');
  }
}

/* ---------------- Bootstrap do administrador ---------------- */

/**
 * Cria o primeiro administrador a partir de ADMIN_USER / ADMIN_PASSWORD, somente se a
 * coleção estiver vazia. Depois disso as variáveis deixam de ter efeito (não há rota pública
 * de cadastro). O índice único em username impede duplicação em execuções concorrentes.
 */
export async function bootstrapAdminIfNeeded(db) {
  const col = db.collection(COLLECTIONS.admins);
  if (await col.estimatedDocumentCount() > 0) return;
  const username = normalizeUsername(process.env.ADMIN_USER);
  const password = process.env.ADMIN_PASSWORD || '';
  if (!username || password.length < MIN_PASSWORD_LENGTH) {
    console.error(`[auth] Nenhum administrador cadastrado e ADMIN_USER/ADMIN_PASSWORD ausentes ou senha com menos de ${MIN_PASSWORD_LENGTH} caracteres.`);
    return;
  }
  try {
    await col.insertOne({
      username,
      passwordHash: await hashPassword(password),
      tokenVersion: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
      createdBy: 'bootstrap-env',
    });
    console.log(`[auth] Administrador inicial "${username}" criado a partir das variáveis de ambiente.`);
  } catch (err) {
    if (err?.code !== 11000) throw err;
  }
}
