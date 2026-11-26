// Fonte única dos tokens de cor do site. Os padrões abaixo são os valores originais do
// index.html — se mudar algum padrão aqui, atualize também o bloco :root do index.html.
import { HttpError } from './http.js';

export const THEME_FIELDS = [
  { key: 'principal', cssVar: '--cor-principal', default: '#A2CFFF', group: 'Identidade', label: 'Cor principal', description: 'Links, cursor, sublinhados e degradês do topo e do convite final.' },
  { key: 'secundaria', cssVar: '--cor-secundaria', default: '#465667', group: 'Identidade', label: 'Cor secundária', description: 'Preços, títulos dos diferenciais e tom profundo dos degradês.' },
  { key: 'complementar', cssVar: '--cor-suave', default: '#8B9AAA', group: 'Identidade', label: 'Cor complementar', description: 'Tom suave dos degradês e títulos do rodapé.' },
  { key: 'destaque', cssVar: '--cor-destaque', default: '#A2CFFF', group: 'Identidade', label: 'Cor de destaque', description: 'Palavra em destaque, rótulos acima dos títulos e ícones.' },

  { key: 'fundo', cssVar: '--cor-fundo', default: '#FFFFFF', group: 'Fundo e texto', label: 'Cor de fundo', description: 'Fundo principal das seções e do cabeçalho fixo.' },
  { key: 'fundoAlternado', cssVar: '--cor-fundo-alt', default: '#F5F4F1', group: 'Fundo e texto', label: 'Fundo alternado', description: 'Seções intercaladas (frase de impacto, Feito à Mão, Instagram).' },
  { key: 'texto', cssVar: '--cor-texto', default: '#17191B', group: 'Fundo e texto', label: 'Cor dos textos', description: 'Títulos, menu e textos principais.' },
  { key: 'textoSuave', cssVar: '--cor-texto-suave', default: '#4B4F53', group: 'Fundo e texto', label: 'Textos secundários', description: 'Descrições de produtos e parágrafos de apoio.' },
  { key: 'rodape', cssVar: '--cor-rodape', default: '#17191B', group: 'Fundo e texto', label: 'Fundo do rodapé', description: 'Cor de fundo do rodapé.' },

  { key: 'botao', cssVar: '--cor-botao', default: '#A2CFFF', group: 'Botões', label: 'Cor dos botões', description: 'Contorno e preenchimento dos botões “Instagram” e “Conhecer a Coleção”.' },
  { key: 'botaoTexto', cssVar: '--cor-botao-texto', default: '#FFFFFF', group: 'Botões', label: 'Texto dos botões', description: 'Texto dos botões preenchidos e fundo do botão claro.' },

  { key: 'bege', cssVar: '--cor-bege', default: '#E5D7BD', group: 'Tons neutros', label: 'Bege', description: 'Fundo das fotos enquanto carregam e da imagem “Sobre”.' },
  { key: 'nude', cssVar: '--cor-nude', default: '#DFD2B8', group: 'Tons neutros', label: 'Nude', description: 'Detalhes do menu mobile e textos do rodapé.' },
];

export const DEFAULT_COLORS = Object.fromEntries(THEME_FIELDS.map((f) => [f.key, f.default]));

const HEX = /^#[0-9a-fA-F]{6}$/;

export function normalizeHex(value) {
  if (typeof value !== 'string') return null;
  let v = value.trim();
  if (!v.startsWith('#')) v = `#${v}`;
  if (/^#[0-9a-fA-F]{3}$/.test(v)) v = `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`;
  return HEX.test(v) ? v.toUpperCase() : null;
}

/** Valida um objeto de cores enviado pelo painel. Todas as chaves são obrigatórias. */
export function parseColors(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'Cores inválidas.');
  const known = new Set(THEME_FIELDS.map((f) => f.key));
  for (const key of Object.keys(input)) {
    if (!known.has(key)) throw new HttpError(400, `Cor desconhecida: ${key.slice(0, 40)}`);
  }
  const out = {};
  for (const field of THEME_FIELDS) {
    const hex = normalizeHex(input[field.key]);
    if (!hex) throw new HttpError(400, `${field.label}: informe uma cor HEX válida (ex.: #A2CFFF).`);
    out[field.key] = hex;
  }
  return out;
}

/** Mescla cores salvas com os padrões (tolerante a campos novos adicionados no futuro). */
export function withDefaults(saved) {
  const out = { ...DEFAULT_COLORS };
  for (const field of THEME_FIELDS) {
    const hex = normalizeHex(saved?.[field.key]);
    if (hex) out[field.key] = hex;
  }
  return out;
}

export function buildThemeCss(colors) {
  const lines = THEME_FIELDS.map((f) => `  ${f.cssVar}: ${colors[f.key]};`);
  return `/* Aura Fios — cores definidas no painel administrativo */\n:root {\n${lines.join('\n')}\n}\n`;
}
