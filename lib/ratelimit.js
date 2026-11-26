// Rate limiting persistido no MongoDB (memória não sobrevive entre invocações serverless).
// Janela fixa: um documento por chave+janela, removido automaticamente pelo índice TTL.
import { COLLECTIONS } from './db.js';

function windowInfo(windowSec) {
  const windowMs = windowSec * 1000;
  const index = Math.floor(Date.now() / windowMs);
  const endsAt = (index + 1) * windowMs;
  return { index, endsAt };
}

function docId(key, windowSec) {
  return `${key}|${windowSec}|${windowInfo(windowSec).index}`;
}

/** Incrementa o contador e informa se o limite foi ultrapassado. */
export async function hit(db, key, { limit, windowSec }) {
  const { endsAt } = windowInfo(windowSec);
  const col = db.collection(COLLECTIONS.rateLimits);
  const _id = docId(key, windowSec);
  let doc;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      doc = await col.findOneAndUpdate(
        { _id },
        { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(endsAt + 60_000) } },
        { upsert: true, returnDocument: 'after' },
      );
      break;
    } catch (err) {
      if (err?.code !== 11000 || attempt === 1) throw err; // corrida no upsert: tenta de novo
    }
  }
  const count = doc?.count ?? 1;
  return {
    allowed: count <= limit,
    count,
    retryAfter: Math.max(1, Math.ceil((endsAt - Date.now()) / 1000)),
  };
}

/** Lê o contador atual sem incrementar. */
export async function peek(db, key, { limit, windowSec }) {
  const { endsAt } = windowInfo(windowSec);
  const doc = await db.collection(COLLECTIONS.rateLimits).findOne({ _id: docId(key, windowSec) });
  const count = doc?.count ?? 0;
  return {
    blocked: count >= limit,
    count,
    retryAfter: Math.max(1, Math.ceil((endsAt - Date.now()) / 1000)),
  };
}

export async function reset(db, key, { windowSec }) {
  await db.collection(COLLECTIONS.rateLimits).deleteOne({ _id: docId(key, windowSec) });
}
