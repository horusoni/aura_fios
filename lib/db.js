// Conexão MongoDB reutilizável entre invocações serverless (cache em globalThis).
import { MongoClient } from 'mongodb';
import { HttpError } from './http.js';

export const COLLECTIONS = {
  products: 'products',
  images: 'product_images',
  settings: 'site_settings',
  admins: 'admins',
  rateLimits: 'rate_limits',
};

const cache = globalThis.__auraFiosMongo || (globalThis.__auraFiosMongo = { client: null, promise: null });

export async function getDb() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('[db] MONGODB_URI não configurada.');
    throw new HttpError(503, 'Serviço temporariamente indisponível.');
  }

  if (!cache.promise) {
    const client = new MongoClient(uri, {
      maxPoolSize: 10,
      minPoolSize: 0,
      serverSelectionTimeoutMS: 8000,
      appName: 'aura-fios',
    });
    cache.promise = client
      .connect()
      .then(async (connected) => {
        cache.client = connected;
        const db = connected.db(process.env.MONGODB_DB || 'aura_fios');
        await ensureIndexes(db);
        return db;
      })
      .catch((err) => {
        cache.promise = null; // permite nova tentativa na próxima requisição
        console.error('[db] Falha ao conectar no MongoDB:', err.message);
        throw new HttpError(503, 'Serviço temporariamente indisponível.');
      });
  }
  return cache.promise;
}

async function ensureIndexes(db) {
  // createIndex é idempotente; roda uma vez por instância (cold start).
  try {
    await Promise.all([
      db.collection(COLLECTIONS.products).createIndex({ published: 1, order: 1 }),
      db.collection(COLLECTIONS.products).createIndex({ order: 1 }),
      db.collection(COLLECTIONS.images).createIndex({ productId: 1 }),
      db.collection(COLLECTIONS.admins).createIndex({ username: 1 }, { unique: true }),
      db.collection(COLLECTIONS.rateLimits).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    ]);
  } catch (err) {
    console.error('[db] Falha ao criar índices:', err.message);
  }
}

/** Usado apenas por scripts de linha de comando para encerrar o processo. */
export async function closeDb() {
  if (cache.client) await cache.client.close();
  cache.client = null;
  cache.promise = null;
}
