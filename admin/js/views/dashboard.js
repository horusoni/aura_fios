// Visão geral: indicadores calculados a partir dos produtos reais do banco.
import { Api } from '../api.js';
import { h, icon, formatBRL } from '../ui.js';
import { sessao } from '../main.js';

const diaFmt = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const horaFmt = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });

function indicador({ rotulo, iconName, valor, nota, alerta, progresso }) {
  return h('div', { class: 'cartao indicador' },
    h('div', { class: 'indicador-rotulo' }, icon(iconName), rotulo),
    h('div', { class: 'indicador-valor' }, valor),
    progresso !== undefined && h('div', { class: 'barra-progresso', role: 'presentation' },
      (() => { const s = h('span'); s.style.width = `${Math.round(progresso * 100)}%`; return s; })()),
    nota && h('div', { class: `indicador-nota${alerta ? ' alerta' : ''}` }, nota));
}

function atalho(href, iconName, titulo, texto, externo = false) {
  return h('a', { class: 'cartao atalho', href, ...(externo ? { target: '_blank', rel: 'noopener' } : {}) },
    h('span', { class: 'atalho-icone' }, icon(iconName)),
    h('span', { class: 'atalho-texto' }, h('strong', {}, titulo), h('span', {}, texto)),
    icon(`atalho-seta fa-solid ${externo ? 'fa-arrow-up-right-from-square' : 'fa-chevron-right'}`));
}

function miniatura(produto) {
  return h('span', { class: 'miniatura' },
    produto.image ? h('img', { src: produto.image, alt: '', loading: 'lazy' }) : icon('fa-regular fa-image'));
}

export async function renderDashboard(root) {
  const nomeExibicao = sessao.username ? `, ${sessao.username}` : '';
  root.append(
    h('div', { class: 'pagina-cabecalho' },
      h('div', {},
        h('h1', { class: 'pagina-titulo' }, `Olá${nomeExibicao}`),
        h('p', { class: 'pagina-sub' }, 'Resumo do catálogo publicado no site Aura Fios.'))),
  );

  const indicadores = h('div', { class: 'indicadores', 'aria-busy': 'true' },
    [0, 1, 2, 3].map(() => h('div', { class: 'cartao indicador' },
      h('div', { class: 'esqueleto' }, ' '), h('div', { class: 'esqueleto indicador-valor' }, ' '))));
  root.append(indicadores);

  const { products } = await Api.listProducts();
  const total = products.length;
  const publicados = products.filter((p) => p.published).length;
  const comImagem = products.filter((p) => p.image).length;
  const semImagem = products.filter((p) => !p.image);
  const precos = products.map((p) => p.price);
  const ultima = products.reduce((acc, p) => (!acc || new Date(p.updatedAt) > new Date(acc.updatedAt) ? p : acc), null);

  indicadores.removeAttribute('aria-busy');
  indicadores.replaceChildren(
    indicador({
      rotulo: 'Produtos cadastrados', iconName: 'fa-solid fa-shirt', valor: String(total),
      nota: total ? `${publicados} publicado${publicados === 1 ? '' : 's'} · ${total - publicados} oculto${total - publicados === 1 ? '' : 's'}` : 'Nenhum produto ainda',
    }),
    indicador({
      rotulo: 'Com imagem', iconName: 'fa-regular fa-image', valor: `${comImagem} de ${total}`,
      progresso: total ? comImagem / total : 0,
      nota: semImagem.length ? `${semImagem.length} sem imagem` : (total ? 'Todos com foto' : ''),
      alerta: semImagem.length > 0,
    }),
    indicador({
      rotulo: 'Faixa de preço', iconName: 'fa-solid fa-tag',
      valor: total ? formatBRL(Math.min(...precos)) : '—',
      nota: total ? `até ${formatBRL(Math.max(...precos))}` : '',
    }),
    indicador({
      rotulo: 'Última alteração', iconName: 'fa-regular fa-clock',
      valor: ultima ? diaFmt.format(new Date(ultima.updatedAt)) : '—',
      nota: ultima ? `${ultima.name} · ${horaFmt.format(new Date(ultima.updatedAt))}` : '',
    }),
  );

  const pendencias = h('div', { class: 'cartao' },
    h('div', { class: 'cartao-cabecalho' }, h('h2', { class: 'cartao-titulo' }, 'Produtos sem imagem'),
      semImagem.length ? h('span', { class: 'selo selo-alerta' }, String(semImagem.length)) : null),
    semImagem.length
      ? h('ul', { class: 'lista-simples' }, semImagem.slice(0, 6).map((p) => h('li', {},
        miniatura(p),
        h('div', { class: 'lista-simples-info' }, h('strong', {}, p.name), h('span', {}, p.priceFormatted)),
        h('a', { class: 'botao botao-secundario botao-pequeno', href: `#/produtos/${p.id}` }, 'Adicionar foto'))))
      : h('p', { class: 'vazio-curto' }, total ? 'Todos os produtos têm imagem. ✓' : 'Cadastre o primeiro produto para começar.'));

  root.append(h('div', { class: 'painel-grade' },
    h('div', { class: 'atalhos' },
      atalho('#/produtos', 'fa-solid fa-shirt', 'Gerenciar produtos', 'Nomes, descrições, preços e fotos do catálogo.'),
      atalho('#/personalizacao', 'fa-solid fa-palette', 'Personalizar cores', 'Ajuste a identidade visual com pré-visualização.'),
      atalho('/', 'fa-solid fa-store', 'Ver o site', 'Abre o site público em uma nova aba.', true)),
    pendencias));
}
