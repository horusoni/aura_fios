// Utilitários de interface: criação segura de elementos (sem innerHTML com dados), toasts e confirmação.

/**
 * h('div', { class: 'x', onclick: fn }, 'texto', filho)
 * Strings viram nós de texto (nunca HTML), evitando XSS com dados do banco.
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
    else if (key in el && typeof value !== 'string') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === undefined || child === null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

/** Substitui os filhos ignorando valores vazios (o replaceChildren nativo os converteria em texto). */
export function preencher(el, ...children) {
  el.replaceChildren(...children.flat(Infinity).filter((c) => c !== undefined && c !== null && c !== false));
}

export const icon = (name) => h('i', { class: name, 'aria-hidden': 'true' });

/* ---------- Formatação ---------- */
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const formatBRL = (cents) => brl.format(cents / 100);
export const centsToInput = (cents) => (cents / 100).toFixed(2).replace('.', ',');
export function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}
const dateFmt = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
export const formatDate = (value) => (value ? dateFmt.format(new Date(value)) : '—');

/** Validação client-side apenas para feedback imediato (o servidor revalida). */
export function parsePriceInput(text) {
  let s = String(text || '').replace(/R\$/gi, '').replace(/[\s ]/g, '');
  if (!s || !/^[\d.,]+$/.test(s)) return null;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    const dec = lastComma > lastDot ? ',' : '.';
    const thou = dec === ',' ? '.' : ',';
    s = s.split(thou).join('').replace(dec, '.');
  } else if (lastComma >= 0) {
    if (s.split(',').length !== 2) return null;
    s = s.replace(',', '.');
  } else if (lastDot >= 0) {
    const parts = s.split('.');
    if (parts.length > 2 || parts[1].length === 3) s = parts.join('');
  }
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const cents = Math.round(parseFloat(s) * 100);
  return cents > 0 ? cents : null;
}

/* ---------- Toasts ---------- */
export function toast(message, type = 'sucesso') {
  const box = document.getElementById('toasts');
  const iconName = type === 'erro' ? 'fa-solid fa-circle-exclamation' : 'fa-solid fa-circle-check';
  let timer;
  const close = () => {
    clearTimeout(timer);
    el.classList.add('saindo');
    setTimeout(() => el.remove(), 220);
  };
  const el = h('div', { class: `toast toast-${type}`, role: type === 'erro' ? 'alert' : 'status' },
    icon(iconName),
    h('p', {}, message),
    h('button', { type: 'button', 'aria-label': 'Fechar notificação', onclick: close }, icon('fa-solid fa-xmark')));
  box.append(el);
  timer = setTimeout(close, type === 'erro' ? 7000 : 3800);
}

/* ---------- Confirmação ---------- */
export function confirmar({ titulo, texto, botao = 'Confirmar', perigo = true }) {
  const dialog = document.getElementById('modalConfirmar');
  document.getElementById('confirmarTitulo').textContent = titulo;
  document.getElementById('confirmarTexto').textContent = texto;
  const botaoEl = document.getElementById('confirmarBotao');
  botaoEl.textContent = botao;
  botaoEl.className = `botao ${perigo ? 'botao-perigo' : 'botao-primario'}`;
  dialog.querySelector('.modal-icone').hidden = !perigo;
  return new Promise((resolve) => {
    dialog.returnValue = '';
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirmar'), { once: true });
    dialog.showModal();
    dialog.querySelector('button[value="cancelar"]').focus();
  });
}

export function setLoading(button, loading) {
  button.classList.toggle('carregando', loading);
  button.disabled = loading;
  button.setAttribute('aria-busy', String(loading));
}
