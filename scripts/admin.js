// Gerenciamento do administrador pela linha de comando (nunca exposto via HTTP).
//   npm run admin:init    cria o admin a partir de ADMIN_USER/ADMIN_PASSWORD, se ainda não existir nenhum
//   npm run admin:reset   redefine usuário e senha do admin existente com ADMIN_USER/ADMIN_PASSWORD
//                         (encerra todas as sessões abertas)
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDb, closeDb, COLLECTIONS } from '../lib/db.js';
import { hashPassword, normalizeUsername, validateNewPassword, bootstrapAdminIfNeeded } from '../lib/auth.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
if (existsSync(join(ROOT, '.env')) && !process.env.AURA_SKIP_DOTENV) process.loadEnvFile(join(ROOT, '.env'));

async function main() {
  const command = process.argv[2];
  const username = normalizeUsername(process.env.ADMIN_USER);
  const password = process.env.ADMIN_PASSWORD || '';
  if (!username) throw new Error('Defina ADMIN_USER.');
  validateNewPassword(password);

  const db = await getDb();
  const admins = db.collection(COLLECTIONS.admins);

  if (command === 'init') {
    const before = await admins.estimatedDocumentCount();
    if (before > 0) {
      console.log('Já existe um administrador cadastrado. Nada foi alterado (use admin:reset para redefinir).');
      return;
    }
    await bootstrapAdminIfNeeded(db);
    console.log(`Administrador "${username}" criado.`);
  } else if (command === 'reset') {
    const existing = await admins.find({}).sort({ createdAt: 1 }).limit(1).next();
    const passwordHash = await hashPassword(password);
    if (!existing) {
      await admins.insertOne({ username, passwordHash, tokenVersion: 0, createdAt: new Date(), updatedAt: new Date(), createdBy: 'cli' });
    } else {
      await admins.updateOne(
        { _id: existing._id },
        { $set: { username, passwordHash, updatedAt: new Date() }, $inc: { tokenVersion: 1 } },
      );
    }
    console.log(`Credenciais de "${username}" redefinidas. Sessões anteriores foram encerradas.`);
  } else {
    console.log('Uso: node scripts/admin.js <init|reset>');
    process.exitCode = 1;
  }
}

main()
  .catch((err) => { console.error('Erro:', err.message); process.exitCode = 1; })
  .finally(closeDb);
