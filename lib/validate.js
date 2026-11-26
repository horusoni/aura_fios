import { ObjectId } from 'mongodb';
import { HttpError } from './http.js';

export function parseObjectId(value, label = 'ID') {
  if (typeof value !== 'string' || !/^[a-f0-9]{24}$/i.test(value)) {
    throw new HttpError(400, `${label} inválido.`);
  }
  return new ObjectId(value);
}

// Remove caracteres de controle (exceto quebra de linha) e normaliza espaços.
export function cleanText(value, { field, max, required = false, multiline = false }) {
  if (value === undefined || value === null) {
    if (required) throw new HttpError(400, `${field} é obrigatório.`);
    return '';
  }
  if (typeof value !== 'string') throw new HttpError(400, `${field} inválido.`);
  let text = value.normalize('NFC').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '');
  text = multiline
    ? text.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
    : text.replace(/\s+/g, ' ').trim();
  if (required && !text) throw new HttpError(400, `${field} é obrigatório.`);
  if (text.length > max) throw new HttpError(400, `${field} deve ter no máximo ${max} caracteres.`);
  return text;
}

export function parseBoolean(value, field) {
  if (typeof value !== 'boolean') throw new HttpError(400, `${field} inválido.`);
  return value;
}

export function parseInteger(value, { field, min, max }) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new HttpError(400, `${field} inválido.`);
  }
  return value;
}

export const MAX_PRICE_CENTS = 100_000_00; // R$ 100.000,00

/**
 * Converte um preço em centavos (inteiro), aceitando o formato brasileiro e o internacional:
 * "89,99", "R$ 1.234,56", "1234.56", "1.234" (milhar), 89.99 (número).
 * Retorna null se o valor for inválido.
 */
export function priceToCents(input) {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return null;
    return Math.round(input * 100);
  }
  if (typeof input !== 'string') return null;
  let s = input.replace(/R\$/gi, '').replace(/[\s ]/g, '');
  if (!s || !/^[\d.,]+$/.test(s)) return null;

  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  let intPart;
  let decPart = '';

  if (lastComma >= 0 && lastDot >= 0) {
    // O separador que aparece por último é o decimal; o outro é de milhar.
    const decSep = lastComma > lastDot ? ',' : '.';
    const thouSep = decSep === ',' ? '.' : ',';
    const [i, d, ...rest] = s.split(decSep);
    if (rest.length) return null;
    if (!/^\d{1,3}([.,]\d{3})*$/.test(i) || i.includes(decSep)) return null;
    intPart = i.split(thouSep).join('');
    decPart = d;
  } else if (lastComma >= 0) {
    const parts = s.split(',');
    if (parts.length !== 2) return null;
    [intPart, decPart] = parts;
  } else if (lastDot >= 0) {
    const parts = s.split('.');
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) {
      // "1.234" ou "1.234.567": pontos como separador de milhar (padrão BR)
      if (!/^\d{1,3}(\.\d{3})+$/.test(s)) return null;
      intPart = parts.join('');
    } else {
      [intPart, decPart] = parts;
    }
  } else {
    intPart = s;
  }

  if (!/^\d+$/.test(intPart || '') || !/^\d{0,2}$/.test(decPart)) return null;
  return parseInt(intPart, 10) * 100 + parseInt((decPart + '00').slice(0, 2), 10);
}

export function parsePrice(input) {
  const cents = priceToCents(input);
  if (cents === null) throw new HttpError(400, 'Preço inválido. Use o formato 89,90.');
  if (cents <= 0) throw new HttpError(400, 'O preço deve ser maior que zero.');
  if (cents > MAX_PRICE_CENTS) throw new HttpError(400, 'Preço acima do limite permitido.');
  return cents;
}

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export function formatBRL(cents) {
  return brl.format(cents / 100).replace(/ /g, ' ');
}

/** Garante que apenas campos esperados foram enviados (bloqueia chaves como "$set"). */
export function assertAllowedKeys(obj, allowed) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) throw new HttpError(400, `Campo não permitido: ${key.slice(0, 40)}`);
  }
}
