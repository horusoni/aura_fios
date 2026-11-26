// Regras de negócio do catálogo: validação, persistência e serialização de produtos.
import { ObjectId } from 'mongodb';
import { COLLECTIONS } from './db.js';
import { HttpError } from './http.js';
import { cleanText, parsePrice, parseBoolean, parseInteger, assertAllowedKeys, formatBRL } from './validate.js';
import { parseImageDataUrl } from './images.js';

export const NAME_MAX = 80;
export const DESCRIPTION_MAX = 600;
const ORDER_MAX = 100000;

const FIELDS = ['name', 'description', 'price', 'published', 'order', 'image', 'removeImage'];

/** Valida o corpo de criação (partial=false) ou edição (partial=true). */
export function parseProductInput(body, { partial }) {
  assertAllowedKeys(body, FIELDS);
  const out = {};
  if (!partial || body.name !== undefined) {
    out.name = cleanText(body.name, { field: 'Nome', max: NAME_MAX, required: true });
  }
  if (!partial || body.description !== undefined) {
    out.description = cleanText(body.description, { field: 'Descrição', max: DESCRIPTION_MAX, multiline: true });
  }
  if (!partial || body.price !== undefined) {
    if (body.price === undefined || body.price === '') throw new HttpError(400, 'Preço é obrigatório.');
    out.priceCents = parsePrice(body.price);
  }
  if (body.published !== undefined) out.published = parseBoolean(body.published, 'Publicado');
  if (body.order !== undefined) out.order = parseInteger(body.order, { field: 'Ordem', min: 0, max: ORDER_MAX });

  if (body.image !== undefined && body.image !== null) out.image = parseImageDataUrl(body.image);
  if (body.removeImage !== undefined) out.removeImage = parseBoolean(body.removeImage, 'Remover imagem');
  if (out.image && out.removeImage) throw new HttpError(400, 'Envie uma nova imagem ou remova a atual, não ambos.');
  return out;
}

async function insertImage(db, productId, image) {
  const doc = {
    _id: new ObjectId(),
    productId,
    mime: image.mime,
    size: image.size,
    data: image.data, // Base64
    createdAt: new Date(),
  };
  await db.collection(COLLECTIONS.images).insertOne(doc);
  return doc;
}

function imageFields(img) {
  return img
    ? { imageId: img._id, imageMime: img.mime, imageSize: img.size }
    : { imageId: null, imageMime: null, imageSize: null };
}

async function nextOrder(db) {
  const last = await db.collection(COLLECTIONS.products)
    .find({}, { projection: { order: 1 } }).sort({ order: -1 }).limit(1).next();
  return last ? (last.order ?? 0) + 1 : 0;
}

export async function createProduct(db, input, adminName = 'admin') {
  const now = new Date();
  const _id = new ObjectId();
  const doc = {
    _id,
    name: input.name,
    description: input.description || '',
    priceCents: input.priceCents,
    published: input.published ?? true,
    order: input.order ?? await nextOrder(db),
    ...imageFields(null),
    createdAt: now,
    updatedAt: now,
    updatedBy: adminName,
  };

  let img = null;
  if (input.image) {
    img = await insertImage(db, _id, input.image);
    Object.assign(doc, imageFields(img));
  }
  try {
    await db.collection(COLLECTIONS.products).insertOne(doc);
  } catch (err) {
    if (img) await db.collection(COLLECTIONS.images).deleteOne({ _id: img._id }).catch(() => {});
    throw err;
  }
  return doc;
}

export async function updateProduct(db, id, input, adminName = 'admin') {
  const products = db.collection(COLLECTIONS.products);
  const current = await products.findOne({ _id: id }, { projection: { imageId: 1 } });
  if (!current) throw new HttpError(404, 'Produto não encontrado.');

  const set = { updatedAt: new Date(), updatedBy: adminName };
  for (const key of ['name', 'description', 'priceCents', 'published', 'order']) {
    if (input[key] !== undefined) set[key] = input[key];
  }

  let newImg = null;
  if (input.image) {
    newImg = await insertImage(db, id, input.image);
    Object.assign(set, imageFields(newImg));
  } else if (input.removeImage) {
    Object.assign(set, imageFields(null));
  }

  let updated;
  try {
    updated = await products.findOneAndUpdate({ _id: id }, { $set: set }, { returnDocument: 'after' });
  } catch (err) {
    if (newImg) await db.collection(COLLECTIONS.images).deleteOne({ _id: newImg._id }).catch(() => {});
    throw err;
  }
  if (!updated) {
    if (newImg) await db.collection(COLLECTIONS.images).deleteOne({ _id: newImg._id }).catch(() => {});
    throw new HttpError(404, 'Produto não encontrado.');
  }

  // Remove a imagem antiga apenas depois que o produto já aponta para a nova.
  if ((newImg || input.removeImage) && current.imageId) {
    await db.collection(COLLECTIONS.images).deleteOne({ _id: current.imageId });
  }
  return updated;
}

export async function deleteProduct(db, id) {
  const deleted = await db.collection(COLLECTIONS.products).findOneAndDelete({ _id: id });
  if (!deleted) throw new HttpError(404, 'Produto não encontrado.');
  await db.collection(COLLECTIONS.images).deleteMany({ productId: id });
  return deleted;
}

const LIST_PROJECTION = {
  name: 1, description: 1, priceCents: 1, published: 1, order: 1,
  imageId: 1, imageMime: 1, imageSize: 1, createdAt: 1, updatedAt: 1,
};

export async function listProducts(db, { publishedOnly }) {
  const filter = publishedOnly ? { published: true } : {};
  return db.collection(COLLECTIONS.products)
    .find(filter, { projection: LIST_PROJECTION })
    .sort({ order: 1, createdAt: 1 })
    .toArray();
}

export function toPublicProduct(p) {
  return {
    id: String(p._id),
    name: p.name,
    description: p.description || '',
    price: p.priceCents,
    priceFormatted: formatBRL(p.priceCents),
    image: p.imageId ? `/api/public/images/${p.imageId}` : null,
  };
}

export function toAdminProduct(p) {
  return {
    id: String(p._id),
    name: p.name,
    description: p.description || '',
    price: p.priceCents,
    priceFormatted: formatBRL(p.priceCents),
    published: p.published !== false,
    order: p.order ?? 0,
    image: p.imageId ? `/api/admin/images/${p.imageId}` : null,
    imageMime: p.imageMime || null,
    imageSize: p.imageSize || null,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}
