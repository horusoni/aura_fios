// Migra o catálogo que estava escrito no index.html (nomes, descrições, preços e fotos reais)
// para o MongoDB. Só roda se a coleção de produtos estiver vazia (use --force para ignorar).
// Uso: npm run seed            (lê MONGODB_URI do .env)
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDb, closeDb, COLLECTIONS } from '../lib/db.js';
import { createProduct } from '../lib/products.js';
import { detectMime, MAX_IMAGE_BYTES } from '../lib/images.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
if (existsSync(join(ROOT, '.env')) && !process.env.AURA_SKIP_DOTENV) process.loadEnvFile(join(ROOT, '.env'));

// Dados extraídos do index.html original (commit 6383426).
export const ORIGINAL_CATALOG = [
  { name: 'Rebecca', price: 8999, image: 'imagens/top/1.jpeg', description: 'Cropped de crochê preta com trama vazada, amarração no pescoço e delicada flor em tom off-white. Uma peça moderna e romântica, feita à mão.' },
  { name: 'Jess', price: 8999, image: 'imagens/top/2.jpeg', description: 'Blusa de crochê dourada com franjas longas e detalhes de miçangas, trazendo um toque elegante e sofisticado.' },
  { name: 'Luna', price: 8999, image: 'imagens/top/3.jpeg', description: 'Duas peças complementares com pontos trabalhados à mão, uma a uma.' },
  { name: 'Serena', price: 8999, image: 'imagens/top/braz.jpeg', description: 'Modelagem envolvente com acabamento premium em cada ponto.' },
  { name: 'Cereja', price: 8999, image: 'imagens/part2/img/red.jpeg', description: 'Peça feita à mão em crochê, com combinação delicada de vermelho e branco. Possui modelagem soltinha, amrração na cintura e acabamento artesanal, trazendo charme e personalidade ao look.' },
  { name: 'Sereia', price: 9499, image: 'imagens/part2/img/saia.jpeg', description: 'Saia feita à mão em crochê, com trama delicada e modelagem leve que valoriza a silhueta. Uma peça charmosa e versátil, perfeita para compor looks de verão com um toque artesanal e exclusivo.' },
  { name: 'Sol', price: 9499, image: 'imagens/part2/img/saia_amarel.jpeg', description: 'Saia de crochê feita à mão, com detalhes delicados e uma modelagem leve e confortável. Uma peça cheia de charme, perfeita para dias ensolarados e para deixar o look ainda mais especial.' },
  { name: 'Lótus', price: 7499, image: 'imagens/part2/img/bolsa.jpeg', description: 'Bolsa de crochê feita à mão, com trama delicada e acabamento artesanal. Leve, charmosa e versátil, perfeita para complementar diferentes looks com um toque único e sofisticado.' },
];

async function loadImage(relPath) {
  const buf = await readFile(join(ROOT, relPath));
  const mime = detectMime(buf);
  if (!mime) throw new Error(`${relPath}: formato não suportado`);
  if (buf.length > MAX_IMAGE_BYTES) throw new Error(`${relPath}: maior que o limite de ${MAX_IMAGE_BYTES} bytes`);
  return { mime, data: buf.toString('base64'), size: buf.length };
}

export async function seed({ force = false, log = console.log } = {}) {
  const db = await getDb();
  const count = await db.collection(COLLECTIONS.products).countDocuments();
  if (count > 0 && !force) {
    log(`A coleção "products" já tem ${count} produto(s). Nada foi alterado (use --force para inserir mesmo assim).`);
    return { inserted: 0 };
  }
  let inserted = 0;
  for (const [order, item] of ORIGINAL_CATALOG.entries()) {
    let image = null;
    try {
      image = await loadImage(item.image);
    } catch (err) {
      log(`  ! Imagem não importada para "${item.name}": ${err.message}`);
    }
    await createProduct(db, {
      name: item.name, description: item.description, priceCents: item.price, published: true, order, image,
    }, 'seed');
    inserted++;
    log(`  ✓ ${item.name}${image ? ` (imagem ${Math.round(image.size / 1024)} KB)` : ' (sem imagem)'}`);
  }
  log(`${inserted} produto(s) importado(s).`);
  return { inserted };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  seed({ force: process.argv.includes('--force') })
    .catch((err) => { console.error('Falha no seed:', err.message); process.exitCode = 1; })
    .finally(closeDb);
}
