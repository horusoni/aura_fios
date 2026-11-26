// Processa a imagem no navegador antes do envio: valida tipo/tamanho, corrige orientação,
// redimensiona, comprime (WebP quando suportado) e converte para Base64 (data URL).

export const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_INPUT_BYTES = 15 * 1024 * 1024; // arquivo original
const MAX_SIDE = 1400; // maior lado em px (cards 3:4 exibidos até ~330px, com folga para telas retina)
const TARGET_BYTES = 450 * 1024; // alvo após compressão
const HARD_LIMIT_BYTES = 1.4 * 1024 * 1024; // abaixo do limite do servidor (1,5 MB)

export class ImageError extends Error {}

async function decode(file) {
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch { /* tenta via <img> */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new ImageError('Não foi possível converter a imagem.'));
    reader.readAsDataURL(blob);
  });
}

let webpSupport;
async function supportsWebp() {
  if (webpSupport === undefined) {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const blob = await canvasToBlob(c, 'image/webp', 0.8);
    webpSupport = blob?.type === 'image/webp';
  }
  return webpSupport;
}

export async function processImage(file) {
  if (!file) throw new ImageError('Nenhum arquivo selecionado.');
  if (!ACCEPTED_TYPES.includes(file.type)) {
    throw new ImageError('Formato não suportado. Envie uma imagem JPG, PNG ou WebP.');
  }
  if (file.size > MAX_INPUT_BYTES) {
    throw new ImageError('Arquivo muito grande. Envie uma imagem de até 15 MB.');
  }

  let source;
  try {
    source = await decode(file);
  } catch {
    throw new ImageError('Não foi possível ler a imagem. O arquivo pode estar corrompido.');
  }
  const srcW = source.width || source.naturalWidth;
  const srcH = source.height || source.naturalHeight;
  if (!srcW || !srcH) throw new ImageError('Imagem inválida.');
  if (srcW < 200 || srcH < 200) throw new ImageError('Imagem muito pequena. Use pelo menos 200 × 200 px.');

  const type = (await supportsWebp()) ? 'image/webp' : 'image/jpeg';
  let scale = Math.min(1, MAX_SIDE / Math.max(srcW, srcH));
  let quality = 0.82;
  let blob;
  let w;
  let hgt;

  for (let attempt = 0; attempt < 8; attempt++) {
    w = Math.round(srcW * scale);
    hgt = Math.round(srcH * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = hgt;
    const ctx = canvas.getContext('2d');
    if (type === 'image/jpeg') { ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, w, hgt); }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, w, hgt);
    blob = await canvasToBlob(canvas, type, quality);
    if (!blob) throw new ImageError('Não foi possível comprimir a imagem.');
    if (blob.size <= TARGET_BYTES) break;
    if (quality > 0.6) quality -= 0.08;
    else scale *= 0.85;
  }
  source.close?.();

  if (blob.size > HARD_LIMIT_BYTES) {
    throw new ImageError('Mesmo após a compressão a imagem ficou grande demais. Tente outra foto.');
  }
  return {
    dataUrl: await blobToDataUrl(blob),
    previewUrl: URL.createObjectURL(blob),
    width: w,
    height: hgt,
    size: blob.size,
    type: blob.type,
    originalSize: file.size,
  };
}
