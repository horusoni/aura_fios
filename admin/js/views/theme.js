// Personalização do Site: cores da identidade visual com pré-visualização ao vivo do site real.
import { Api } from '../api.js';
import { h, icon, toast, confirmar, setLoading, formatDate } from '../ui.js';
import { definirGuardaSaida } from '../main.js';

const normalizarHex = (valor) => {
  let v = String(valor || '').trim();
  if (!v.startsWith('#')) v = `#${v}`;
  if (/^#[0-9a-f]{3}$/i.test(v)) v = `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`;
  return /^#[0-9a-f]{6}$/i.test(v) ? v.toUpperCase() : null;
};

export async function renderTheme(root) {
  const carregando = h('div', { class: 'cartao cartao-corpo' }, h('div', { class: 'esqueleto' }, ' '));
  root.append(carregando);
  const { fields, colors, defaults, updatedAt } = await Api.getSettings();
  carregando.remove();

  let salvas = { ...colors };
  const atuais = { ...colors };
  const invalidos = new Set();
  const linhas = new Map();

  /* ---------- Cabeçalho ---------- */
  const infoSalvo = h('p', { class: 'pagina-sub' });
  const desenharInfoSalvo = (data) => {
    infoSalvo.textContent = data ? `Última alteração salva em ${formatDate(data)}.` : 'Usando as cores originais da Aura Fios.';
  };
  desenharInfoSalvo(updatedAt);

  root.append(h('div', { class: 'pagina-cabecalho' },
    h('div', {}, h('h1', { class: 'pagina-titulo' }, 'Personalização do Site'), infoSalvo),
    h('div', { class: 'pagina-acoes' },
      h('button', { type: 'button', class: 'botao botao-secundario', onclick: restaurarPadrao }, icon('fa-solid fa-rotate-left'), 'Restaurar cores padrão'))));

  /* ---------- Pré-visualização ---------- */
  const iframe = h('iframe', { src: '/?previa=1', title: 'Pré-visualização do site', loading: 'eager' });
  const palco = h('div', { class: 'previa-palco' }, iframe);
  let modo = 'desktop';
  const botoesModo = ['desktop', 'mobile'].map((m) => h('button', {
    type: 'button', 'aria-pressed': String(m === modo), dataset: { modo: m },
    onclick: () => { modo = m; botoesModo.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.modo === m))); ajustarPalco(); },
  }, icon(m === 'desktop' ? 'fa-solid fa-desktop' : 'fa-solid fa-mobile-screen'), h('span', { class: 'sr-only' }, m === 'desktop' ? 'Computador' : 'Celular')));

  function ajustarPalco() {
    const largura = palco.clientWidth;
    const altura = palco.clientHeight;
    if (!largura || !altura) return;
    palco.classList.toggle('mobile', modo === 'mobile');
    const base = modo === 'desktop' ? 1280 : 390;
    const margem = modo === 'desktop' ? 0 : 16;
    const escala = Math.min(1, (largura - margem * 2) / base);
    iframe.style.width = `${base}px`;
    iframe.style.height = `${(altura - margem * 2) / escala}px`;
    iframe.style.top = `${margem}px`;
    iframe.style.transform = `translateX(-50%) scale(${escala})`;
  }
  const observador = new ResizeObserver(ajustarPalco);
  observador.observe(palco);

  function aplicarNaPrevia(campos = fields) {
    try {
      const raiz = iframe.contentDocument?.documentElement;
      if (!raiz) return;
      for (const f of campos) raiz.style.setProperty(f.cssVar, atuais[f.key]);
    } catch { /* iframe ainda carregando */ }
  }
  iframe.addEventListener('load', () => aplicarNaPrevia());

  /* ---------- Campos ---------- */
  function criarLinha(f) {
    const seletor = h('input', { type: 'color', value: atuais[f.key].toLowerCase(), 'aria-label': `${f.label}: seletor de cor` });
    const hex = h('input', { type: 'text', class: 'cor-hex', value: atuais[f.key], maxlength: '7', spellcheck: 'false', autocomplete: 'off', 'aria-label': `${f.label}: código HEX` });
    const restaurar = h('button', {
      type: 'button', class: 'botao-icone cor-restaurar', title: 'Voltar ao padrão', 'aria-label': `Voltar ${f.label} ao padrão`,
      onclick: () => definir(f, defaults[f.key]),
    }, icon('fa-solid fa-rotate-left'));

    seletor.addEventListener('input', () => definir(f, seletor.value.toUpperCase(), 'seletor'));
    hex.addEventListener('input', () => {
      const v = normalizarHex(hex.value);
      if (v) definir(f, v, 'hex');
      else { invalidos.add(f.key); hex.classList.add('invalido'); atualizarBarra(); }
    });
    // Seleciona o código ao focar: com maxlength=7 o campo cheio não aceitaria digitação.
    let acabouDeFocar = false;
    hex.addEventListener('focus', () => { hex.select(); acabouDeFocar = true; });
    hex.addEventListener('mouseup', (e) => { if (acabouDeFocar) e.preventDefault(); acabouDeFocar = false; });
    hex.addEventListener('blur', () => { if (!invalidos.has(f.key)) hex.value = atuais[f.key]; });

    linhas.set(f.key, { seletor, hex, restaurar });
    return h('div', { class: 'cor-linha' },
      h('label', { class: 'cor-amostra' }, seletor),
      h('div', { class: 'cor-texto' }, h('strong', {}, f.label), h('span', {}, f.description)),
      hex, restaurar);
  }

  function definir(f, valor, origem) {
    atuais[f.key] = valor;
    invalidos.delete(f.key);
    const l = linhas.get(f.key);
    l.hex.classList.remove('invalido');
    if (origem !== 'seletor') l.seletor.value = valor.toLowerCase();
    if (origem !== 'hex') l.hex.value = valor;
    l.restaurar.disabled = valor === defaults[f.key];
    aplicarNaPrevia([f]);
    atualizarBarra();
  }

  const grupos = [...new Set(fields.map((f) => f.group))];
  const painel = h('div', { class: 'cartao' },
    grupos.map((g) => h('section', { class: 'tema-grupo' },
      h('h2', { class: 'tema-grupo-titulo' }, g),
      fields.filter((f) => f.group === g).map(criarLinha))));

  /* ---------- Barra de salvar ---------- */
  const textoBarra = h('span');
  const botaoSalvar = h('button', { type: 'button', class: 'botao botao-primario botao-pequeno', onclick: salvar }, 'Salvar e publicar');
  const botaoDescartar = h('button', { type: 'button', class: 'botao botao-secundario botao-pequeno', onclick: descartar }, 'Descartar');
  const barra = h('div', { class: 'barra-salvar', hidden: true, role: 'region', 'aria-label': 'Alterações não salvas' },
    textoBarra, h('div', { class: 'barra-salvar-acoes' }, botaoDescartar, botaoSalvar));

  const alteradas = () => fields.filter((f) => atuais[f.key] !== salvas[f.key]);
  function atualizarBarra() {
    const n = alteradas().length;
    const pendente = n > 0 || invalidos.size > 0;
    barra.hidden = !pendente;
    document.body.dataset.alteracoesPendentes = pendente ? '1' : '';
    textoBarra.textContent = invalidos.size
      ? 'Corrija os códigos HEX destacados para salvar.'
      : `${n} cor${n === 1 ? '' : 'es'} alterada${n === 1 ? '' : 's'} — visível só na pré-visualização até salvar.`;
    botaoSalvar.disabled = invalidos.size > 0 || n === 0;
  }

  function aplicarTodos(origemValores) {
    for (const f of fields) definir(f, origemValores[f.key]);
  }

  async function salvar() {
    if (invalidos.size) return;
    setLoading(botaoSalvar, true);
    botaoDescartar.disabled = true;
    try {
      const res = await Api.saveSettings({ ...atuais });
      salvas = { ...res.colors };
      aplicarTodos(salvas);
      desenharInfoSalvo(res.updatedAt);
      toast('Cores salvas. O site já está usando a nova paleta.');
    } catch (err) {
      if (err.status !== 401) toast(err.message, 'erro');
    } finally {
      setLoading(botaoSalvar, false);
      botaoDescartar.disabled = false;
      atualizarBarra();
    }
  }

  function descartar() {
    for (const f of fields) {
      invalidos.delete(f.key);
      definir(f, salvas[f.key]);
    }
  }

  async function restaurarPadrao() {
    const ok = await confirmar({
      titulo: 'Restaurar cores padrão?',
      texto: 'Todas as cores voltam aos valores originais da Aura Fios na pré-visualização. Depois, clique em “Salvar e publicar” para aplicar no site.',
      botao: 'Restaurar', perigo: false,
    });
    if (!ok) return;
    invalidos.clear();
    aplicarTodos(defaults);
  }

  root.append(h('div', { class: 'tema-grade' },
    h('div', {}, painel, barra),
    h('div', { class: 'cartao previa' },
      h('div', { class: 'previa-barra' },
        h('span', { class: 'cartao-titulo' }, h('span', { class: 'previa-ponto', 'aria-hidden': 'true' }), 'Pré-visualização ao vivo'),
        h('div', { class: 'filtros', role: 'group', 'aria-label': 'Tamanho da pré-visualização' }, botoesModo)),
      palco)));

  for (const f of fields) linhas.get(f.key).restaurar.disabled = atuais[f.key] === defaults[f.key];
  atualizarBarra();
  ajustarPalco();

  definirGuardaSaida(async () => {
    if (!alteradas().length && !invalidos.size) return true;
    return confirmar({ titulo: 'Sair sem salvar?', texto: 'As cores alteradas ainda não foram salvas e serão descartadas.', botao: 'Sair sem salvar' });
  });

  return () => {
    observador.disconnect();
    document.body.dataset.alteracoesPendentes = '';
  };
}
