// Inicialização do painel: verificação de sessão, login/logout, expiração e roteamento por hash.
import { Api, setUnauthorizedHandler } from './api.js';
import { setLoading, toast } from './ui.js';
import { renderDashboard } from './views/dashboard.js';
import { renderProducts } from './views/products.js';
import { renderTheme } from './views/theme.js';
import { renderAccount } from './views/account.js';

const telas = {
  carregando: document.getElementById('telaCarregando'),
  login: document.getElementById('telaLogin'),
  app: document.getElementById('telaApp'),
};
const pagina = document.getElementById('pagina');

const ROTAS = {
  painel: { titulo: 'Visão geral', render: renderDashboard },
  produtos: { titulo: 'Produtos', render: renderProducts },
  personalizacao: { titulo: 'Personalização do Site', render: renderTheme },
  conta: { titulo: 'Conta e segurança', render: renderAccount },
};

export const sessao = { username: '', expiresAt: 0 };
let timerExpiracao;
let limparRotaAtual = null;
let guardaSaida = null; // função que pergunta antes de sair de uma tela com alterações

export function definirGuardaSaida(fn) { guardaSaida = fn; }

function mostrar(nome) {
  for (const [k, el] of Object.entries(telas)) el.hidden = k !== nome;
}

/* ---------------- Sessão ---------------- */

export function atualizarSessao({ username, expiresAt }) {
  if (username) sessao.username = username;
  if (expiresAt) sessao.expiresAt = expiresAt;
  document.getElementById('nomeUsuario').textContent = sessao.username;
  document.getElementById('avatarUsuario').textContent = (sessao.username || 'A').charAt(0);
  clearTimeout(timerExpiracao);
  const restante = sessao.expiresAt - Date.now();
  // setTimeout aceita no máximo ~24 dias; a sessão dura 8 horas.
  if (restante > 0) timerExpiracao = setTimeout(() => encerrarSessao('expirada'), Math.min(restante, 2 ** 31 - 1));
}

function encerrarSessao(motivo) {
  clearTimeout(timerExpiracao);
  limparRotaAtual?.();
  limparRotaAtual = null;
  guardaSaida = null;
  pagina.replaceChildren();
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  sessao.username = '';
  sessao.expiresAt = 0;
  mostrarLogin(motivo === 'expirada'
    ? 'Sua sessão expirou. Entre novamente para continuar.'
    : motivo === 'saiu' ? 'Você saiu do painel.' : '');
}

// Qualquer 401 durante o uso (token expirado, revogado por logout em outro dispositivo, troca de senha)
// leva de volta ao login sem perder o contexto da URL.
setUnauthorizedHandler(() => {
  if (sessao.username) encerrarSessao('expirada');
});

/* ---------------- Login ---------------- */

const formLogin = document.getElementById('formLogin');
const loginErro = document.getElementById('loginErro');
const loginAviso = document.getElementById('loginAviso');

function mostrarLogin(aviso = '') {
  loginErro.hidden = true;
  loginAviso.hidden = !aviso;
  loginAviso.textContent = aviso;
  formLogin.password.value = '';
  mostrar('login');
  document.title = 'Entrar | Aura Fios';
  (formLogin.username.value ? formLogin.password : formLogin.username).focus();
}

formLogin.addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = formLogin.username.value.trim();
  const password = formLogin.password.value;
  loginAviso.hidden = true;
  if (!username || !password) {
    loginErro.textContent = 'Informe usuário e senha.';
    loginErro.hidden = false;
    return;
  }
  const botao = document.getElementById('botaoEntrar');
  setLoading(botao, true);
  loginErro.hidden = true;
  try {
    const dados = await Api.login(username, password);
    formLogin.password.value = '';
    iniciarApp(dados);
  } catch (err) {
    loginErro.textContent = err.message;
    loginErro.hidden = false;
    formLogin.password.select();
  } finally {
    setLoading(botao, false);
  }
});

document.querySelectorAll('[data-alternar-senha]').forEach((botao) => {
  botao.addEventListener('click', () => {
    const input = botao.parentElement.querySelector('input');
    const mostrarSenha = input.type === 'password';
    input.type = mostrarSenha ? 'text' : 'password';
    botao.setAttribute('aria-label', mostrarSenha ? 'Ocultar senha' : 'Mostrar senha');
    botao.firstElementChild.className = mostrarSenha ? 'fa-regular fa-eye-slash' : 'fa-regular fa-eye';
  });
});

/* ---------------- Logout ---------------- */

export async function sair() {
  if (guardaSaida && !(await guardaSaida())) return;
  try {
    await Api.logout();
  } catch {
    // Mesmo se a rede falhar, a sessão local é encerrada; o cookie expira sozinho.
  }
  encerrarSessao('saiu');
}
document.getElementById('botaoSair').addEventListener('click', sair);

/* ---------------- Menu mobile ---------------- */

const app = telas.app;
const botaoMenu = document.getElementById('botaoMenu');
function alternarMenu(aberto) {
  app.classList.toggle('menu-aberto', aberto);
  botaoMenu.setAttribute('aria-expanded', String(aberto));
}
botaoMenu.addEventListener('click', () => alternarMenu(!app.classList.contains('menu-aberto')));
document.getElementById('sidebarFundo').addEventListener('click', () => alternarMenu(false));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') alternarMenu(false); });

/* ---------------- Roteamento ---------------- */

function rotaAtual() {
  const nome = location.hash.replace(/^#\/?/, '').split('/')[0];
  return ROTAS[nome] ? nome : 'painel';
}

let rotaRenderizada = null;
async function navegar() {
  if (!sessao.username) return;
  const nome = rotaAtual();
  if (nome === rotaRenderizada) return;

  if (guardaSaida && !(await guardaSaida())) {
    history.replaceState(null, '', `#/${rotaRenderizada}`);
    return;
  }
  guardaSaida = null;
  limparRotaAtual?.();
  limparRotaAtual = null;
  rotaRenderizada = nome;

  const rota = ROTAS[nome];
  document.title = `${rota.titulo} | Aura Fios`;
  document.querySelectorAll('.sidebar-nav a').forEach((a) => {
    const ativo = a.dataset.rota === nome;
    a.classList.toggle('ativo', ativo);
    if (ativo) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  alternarMenu(false);
  pagina.replaceChildren();
  pagina.scrollIntoView({ block: 'start' });
  try {
    limparRotaAtual = (await rota.render(pagina)) || null;
  } catch (err) {
    if (err?.status !== 401) {
      console.error(err);
      toast(err.message || 'Erro ao carregar a página.', 'erro');
    }
  }
  pagina.focus({ preventScroll: true });
}
window.addEventListener('hashchange', navegar);

window.addEventListener('beforeunload', (e) => {
  if (document.body.dataset.alteracoesPendentes === '1') {
    e.preventDefault();
    e.returnValue = '';
  }
});

function iniciarApp(dados) {
  atualizarSessao(dados);
  mostrar('app');
  rotaRenderizada = null;
  if (!location.hash) history.replaceState(null, '', '#/painel');
  navegar();
}

/* ---------------- Início ---------------- */

(async function iniciar() {
  try {
    iniciarApp(await Api.me());
  } catch (err) {
    mostrarLogin(err.code === 'session_expired' ? 'Sua sessão expirou. Entre novamente para continuar.' : '');
    if (err.status && err.status !== 401) {
      loginErro.textContent = err.message;
      loginErro.hidden = false;
    }
  }
})();
