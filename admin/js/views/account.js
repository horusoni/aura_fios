// Conta e segurança: dados da sessão, troca de senha e saída.
import { Api } from '../api.js';
import { h, icon, toast, setLoading, formatDate } from '../ui.js';
import { sessao, atualizarSessao, sair } from '../main.js';

const MIN = 10;

function campoSenha(rotulo, nome, autocomplete) {
  const input = h('input', { type: 'password', name: nome, autocomplete, required: true, maxlength: '200' });
  const alternar = h('button', {
    type: 'button', class: 'botao-icone', 'aria-label': 'Mostrar senha',
    onclick: () => {
      const mostrar = input.type === 'password';
      input.type = mostrar ? 'text' : 'password';
      alternar.setAttribute('aria-label', mostrar ? 'Ocultar senha' : 'Mostrar senha');
      alternar.firstElementChild.className = mostrar ? 'fa-regular fa-eye-slash' : 'fa-regular fa-eye';
    },
  }, icon('fa-regular fa-eye'));
  return { input, el: h('label', { class: 'campo' }, h('span', { class: 'campo-rotulo' }, rotulo), h('span', { class: 'campo-senha' }, input, alternar)) };
}

export async function renderAccount(root) {
  root.append(h('div', { class: 'pagina-cabecalho' },
    h('div', {}, h('h1', { class: 'pagina-titulo' }, 'Conta e segurança'),
      h('p', { class: 'pagina-sub' }, 'Gerencie o acesso ao painel administrativo.'))));

  const atual = campoSenha('Senha atual', 'currentPassword', 'current-password');
  const nova = campoSenha('Nova senha', 'newPassword', 'new-password');
  const repetir = campoSenha('Confirme a nova senha', 'confirmPassword', 'new-password');
  const erro = h('div', { class: 'aviso aviso-erro', role: 'alert', hidden: true });
  const botao = h('button', { type: 'submit', class: 'botao botao-primario' }, 'Alterar senha');
  const expira = h('dd', {}, formatDate(sessao.expiresAt));

  const form = h('form', { class: 'cartao-corpo', novalidate: true },
    erro, atual.el, nova.el,
    h('p', { class: 'campo-ajuda' }, `Mínimo de ${MIN} caracteres. Prefira uma frase longa e única.`),
    repetir.el,
    h('div', { class: 'conta-acoes' }, botao));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    erro.hidden = true;
    const falha = (msg) => { erro.textContent = msg; erro.hidden = false; };
    if (!atual.input.value) return falha('Informe a senha atual.');
    if (nova.input.value.length < MIN) return falha(`A nova senha deve ter pelo menos ${MIN} caracteres.`);
    if (nova.input.value !== repetir.input.value) return falha('A confirmação não corresponde à nova senha.');
    if (nova.input.value === atual.input.value) return falha('A nova senha deve ser diferente da atual.');
    setLoading(botao, true);
    try {
      const res = await Api.changePassword(atual.input.value, nova.input.value);
      atualizarSessao({ expiresAt: res.expiresAt });
      expira.textContent = formatDate(res.expiresAt);
      form.reset();
      toast('Senha alterada. Outras sessões abertas foram encerradas.');
    } catch (err) {
      if (err.status !== 401) falha(err.message);
    } finally {
      setLoading(botao, false);
    }
  });

  root.append(h('div', { class: 'conta-grade' },
    h('div', { class: 'cartao' },
      h('div', { class: 'cartao-cabecalho' }, h('h2', { class: 'cartao-titulo' }, 'Alterar senha')),
      form),
    h('div', { class: 'cartao' },
      h('div', { class: 'cartao-cabecalho' }, h('h2', { class: 'cartao-titulo' }, 'Sessão atual')),
      h('div', { class: 'cartao-corpo' },
        h('dl', { class: 'dados-lista' },
          h('dt', {}, 'Usuário'), h('dd', {}, sessao.username),
          h('dt', {}, 'Sessão válida até'), expira,
          h('dt', {}, 'Proteção'), h('dd', {}, 'Cookie HttpOnly · bloqueio após tentativas falhas')),
        h('p', { class: 'campo-ajuda conta-acoes' }, 'Ao sair, o token é revogado no servidor e todas as sessões abertas são encerradas.'),
        h('div', {}, h('button', { type: 'button', class: 'botao botao-secundario', onclick: sair }, icon('fa-solid fa-arrow-right-from-bracket'), 'Sair do painel'))))));
}
