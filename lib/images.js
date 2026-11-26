// Validação de imagens recebidas em Base64 (data URL).
// O painel redimensiona e comprime no navegador (WebP); aqui o backend revalida tudo.
import { HttpError } from './http.js';

export const ALLOWED_IMAGE_TYPES = ['image/webp', 'image/jpeg', 'image/png'];
// Limite por imagem já comprimida. Cada imagem fica em um documento próprio
// (coleção product_images), muito abaixo do limite de 16 MB do BSON.
export const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;

function matchesSignature(mime, buf) {
  if (mime === 'image/jpeg') return buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (mime === 'image/png') {
    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    return buf.length > 8 && sig.every((b, i) => buf[i] === b);
  }
  if (mime === 'image/webp') {
    return buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
  }
  return false;
}

export function detectMime(buf) {
  return ALLOWED_IMAGE_TYPES.find((m) => matchesSignature(m, buf)) || null;
}

/** Valida um data URL e devolve { mime, data (Base64 canônico), size }. */
export function parseImageDataUrl(value) {
  if (typeof value !== 'string') throw new HttpError(400, 'Imagem inválida.');
  // Checagem barata de tamanho antes de decodificar (Base64 ≈ 4/3 do binário).
  if (value.length > Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 64) {
    throw new HttpError(413, 'A imagem é muito grande. O limite é 1,5 MB após a compressão.');
  }
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) throw new HttpError(400, 'Formato de imagem inválido.');
  const [, mime, b64] = match;
  if (!ALLOWED_IMAGE_TYPES.includes(mime)) {
    throw new HttpError(415, 'Tipo de imagem não suportado. Use WebP, JPEG ou PNG.');
  }
  const buf = Buffer.from(b64, 'base64');
  if (!buf.length) throw new HttpError(400, 'Imagem vazia.');
  if (buf.length > MAX_IMAGE_BYTES) {
    throw new HttpError(413, 'A imagem é muito grande. O limite é 1,5 MB após a compressão.');
  }
  if (!matchesSignature(mime, buf)) {
    throw new HttpError(400, 'O arquivo não é uma imagem válida.');
  }
  return { mime, data: buf.toString('base64'), size: buf.length };
}
