# Aura Fios — site + painel administrativo

Site estático (HTML/CSS/JS, sem build) com API serverless na Vercel e persistência no MongoDB Atlas.
Produtos, preços, fotos e cores do site são gerenciados em **`/admin`**, sem redeploy.

## Estrutura

```
index.html                 Site público (coleção carregada de /api/public/products; cores via /api/public/theme)
imagens/                   Fotos estáticas do site (hero, galeria, "Sobre"). Fotos de produtos ficam no MongoDB.
admin/                     Painel administrativo (/admin)
  index.html, admin.css
  js/main.js               Sessão, login/logout, expiração, rotas
  js/api.js                Cliente da API (cookie HttpOnly + cabeçalho anti-CSRF)
  js/image.js              Redimensiona/comprime (WebP) e converte para Base64 no navegador
  js/ui.js                 Elementos, toasts, modal de confirmação, formatação BRL
  js/views/                dashboard, products, theme, account
api/index.js               Função serverless única que atende /api/* (rewrite no vercel.json)
lib/                       Backend: db, auth (JWT/scrypt/CSRF), ratelimit, routes, products, images, theme, validate, http
scripts/seed.js            Importa o catálogo original (8 peças + fotos reais) para o MongoDB
scripts/admin.js           Cria/redefine o administrador pela linha de comando
scripts/dev-server.js      Servidor local que reproduz a Vercel (estáticos + vercel.json + API)
tests/api.test.js          Testes de integração contra um MongoDB real
vercel.json                Rewrite da API, cabeçalhos de segurança, bloqueio de arquivos-fonte
```

## Variáveis de ambiente

| Variável | Obrigatória | Finalidade |
|---|---|---|
| `MONGODB_URI` | sim | String de conexão do MongoDB Atlas. |
| `MONGODB_DB` | não | Nome do banco (padrão `aura_fios`). |
| `JWT_SECRET` | sim | Segredo para assinar os tokens (mín. 32 caracteres aleatórios). Trocar o valor encerra todas as sessões. |
| `ADMIN_USER` | 1º acesso | Usuário do administrador inicial. |
| `ADMIN_PASSWORD` | 1º acesso | Senha inicial (mín. 10 caracteres). Pode ser removida depois do primeiro login. |

Gerar um `JWT_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Para desenvolvimento, copie `.env.example` para `.env` (o `.env` está no `.gitignore`).

## Configurar o MongoDB Atlas

1. Crie um cluster (o gratuito M0 atende) em https://cloud.mongodb.com.
2. **Database Access** → crie um usuário com permissão *readWrite* no banco `aura_fios`.
3. **Network Access** → libere `0.0.0.0/0` (a Vercel não tem IP fixo no plano Hobby). A senha forte do usuário do banco é a proteção.
4. **Connect → Drivers** → copie a URI `mongodb+srv://...` para `MONGODB_URI`.

Coleções criadas automaticamente (os índices são criados na primeira conexão):

| Coleção | Conteúdo |
|---|---|
| `products` | nome, descrição, preço em centavos, publicado, ordem, referência da imagem |
| `product_images` | uma imagem por documento, em Base64 (máx. 1,5 MB), ligada ao produto |
| `site_settings` | documento `theme` com as cores |
| `admins` | usuário, hash scrypt da senha, versão do token |
| `rate_limits` | contadores de tentativas (expiram sozinhos por índice TTL) |

## Importar o catálogo atual

Com o `.env` apontando para o Atlas:

```bash
npm install
npm run seed
```

Importa as 8 peças que estavam no HTML (nomes, descrições, preços e fotos reais de `imagens/`). Se já houver produtos, o script não faz nada.

## Administrador

- **Automático:** no primeiro login, se a coleção `admins` estiver vazia, o admin é criado a partir de `ADMIN_USER`/`ADMIN_PASSWORD` (com hash). Isso acontece uma única vez; não existe rota pública de cadastro.
- **Pela linha de comando:** `npm run admin:init` (cria, se não existir) ou `npm run admin:reset` (redefine usuário e senha com os valores do `.env` e encerra todas as sessões).
- A senha também pode ser trocada no painel, em **Conta e segurança**.

## Acessar o painel

`https://SEU-DOMINIO/admin` — localmente, `http://localhost:3000/admin` após `npm run dev`.

## Deploy na Vercel

1. Em **Project → Settings → Environment Variables**, cadastre `MONGODB_URI`, `JWT_SECRET`, `ADMIN_USER`, `ADMIN_PASSWORD` (e `MONGODB_DB`, se quiser outro nome) para *Production* (e *Preview*, se usar).
2. Em **Settings → Build & Development**, mantenha o Framework Preset como **Other**, sem comando de build e sem Output Directory.
3. Faça o deploy (push no GitHub). A Vercel instala as dependências e publica `api/index.js` como função.
4. Rode `npm run seed` localmente apontando para o Atlas (uma vez).
5. Acesse `/admin`, entre e, se quiser, remova `ADMIN_PASSWORD` das variáveis da Vercel.

## Segurança

- JWT HS256 com expiração de 8 h, em cookie `HttpOnly`, `SameSite=Strict`, `Secure` em produção e restrito ao caminho `/api/admin`. O token nunca é exposto ao JavaScript.
- Logout e troca de senha revogam os tokens no servidor (versão do token no banco).
- Senhas com scrypt (sal aleatório, comparação em tempo constante); usuário inexistente leva o mesmo tempo que senha errada.
- CSRF: cookie SameSite=Strict + cabeçalho obrigatório `X-Aura-Admin` + verificação de `Origin`; a API só aceita JSON.
- Limite de tentativas de login (5 por usuário e 10 por IP a cada 15 min) e de escritas administrativas (300 a cada 5 min), guardado no MongoDB.
- Validação no servidor de todos os campos (lista de campos permitidos, tipos, tamanhos, IDs `ObjectId`), o que bloqueia injeção NoSQL.
- Imagens: tipo verificado pela assinatura binária (JPEG/PNG/WebP), limite de tamanho e servidas com `nosniff` e CSP `sandbox`.
- Cores validadas como HEX `#RRGGBB` (sem injeção de CSS).
- Sem CORS: a API só atende o próprio domínio. O painel usa CSP restritiva, `X-Frame-Options: DENY` e `noindex`.
- `lib/`, `scripts/`, `tests/`, `package.json` e `.env.example` não são servidos como arquivos estáticos.

## Cache e atualização

- `/api/public/products`, `/api/public/settings` e `/api/public/theme` respondem com `ETag` e `must-revalidate`: o navegador sempre confirma com o servidor (resposta 304, leve, quando nada mudou), então preço e cor novos aparecem no próximo carregamento.
- `/api/public/images/:id` tem cache de 1 ano: cada troca de foto gera um novo ID, então a URL antiga nunca mostra a foto nova e vice-versa.

## Desenvolvimento e testes

```bash
npm install
npm run dev     # http://localhost:3000 e /admin (lê o .env)
npm test        # requer um MongoDB local em mongodb://127.0.0.1:27017 (ou TEST_MONGODB_URI)
```

Os testes usam o banco `aura_fios_test`, que é apagado no início de cada execução.

## Cores (Personalização do Site)

As cores viram variáveis CSS (`--cor-principal`, `--cor-secundaria`, `--cor-suave`, `--cor-destaque`, `--cor-fundo`, `--cor-fundo-alt`, `--cor-texto`, `--cor-texto-suave`, `--cor-rodape`, `--cor-botao`, `--cor-botao-texto`, `--cor-bege`, `--cor-nude`). Os padrões ficam em `lib/theme.js` e no `:root` do `index.html`: se mudar um padrão, altere os dois.
