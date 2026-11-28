import { readFileSync } from 'node:fs';
import type { Charge, ParsedStatement } from './types.js';
import { normalizeMerchant } from './normalize.js';
import { SPEC } from './spec-constants.js';

/** Minimal RFC-4180 CSV parser: quotes, escaped quotes, CRLF, embedded newlines. */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  return rows;
}

const HEADER_ALIASES: Record<string, string[]> = {
  date: ['date', 'posted date', 'transaction date', 'posted'],
  description: ['description', 'merchant', 'name', 'memo', 'payee', 'details'],
  amount: ['amount', 'value', 'charge', 'debit'],
  currency: ['currency', 'curr', 'ccy'],
};

function findColumn(header: string[], canonical: string): number {
  const aliases = HEADER_ALIASES[canonical] ?? [];
  for (let i = 0; i < header.length; i++) {
    const h = header[i].trim().toLowerCase().replace(/^"|"$/g, '');
    if (aliases.includes(h)) return i;
  }
  return -1;
}

export function parseDate(raw: string): Date | null {
  const s = raw.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) {
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]) return d;
    return null;
  }
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) {
    const d = new Date(Date.UTC(+m[3], +m[1] - 1, +m[2]));
    if (d.getUTCMonth() === +m[1] - 1 && d.getUTCDate() === +m[2]) return d;
  }
  return null;
}

export function parseAmount(raw: string): number | null {
  const s = raw.trim().replace(/[$€£¥,\s]/g, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function parseStatement(text: string): ParsedStatement {
  const rows = parseCsvRows(text.replace(/^\uFEFF/, ''));
  if (rows.length === 0) return { charges: [], skippedRows: 0, currencies: [] };

  const header = rows[0];
  const dateCol = findColumn(header, 'date');
  const descCol = findColumn(header, 'description');
  const amountCol = findColumn(header, 'amount');
  const currCol = findColumn(header, 'currency');
  if (dateCol < 0 || descCol < 0 || amountCol < 0) {
    throw new Error(`CSV missing required columns. Need one of: date, description, amount. Got: ${header.join(', ')}`);
  }

  const charges: Charge[] = [];
  const currencies = new Set<string>();
  let skippedRows = 0;

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const date = parseDate(row[dateCol] ?? '');
    const description = (row[descCol] ?? '').trim();
    const amount = parseAmount(row[amountCol] ?? '');
    const currency = (currCol >= 0 ? row[currCol] : '')?.trim().toUpperCase() || 'USD';

    if (!date || !description || amount === null) { skippedRows++; continue; }
    // $0.00 / -0.00 rows are retained only as trial signals (Spec §7).
    const isTrialSignal = amount === 0 && SPEC.trialMarkers.some((m) => description.toLowerCase().includes(m));
    if (amount > 0 || (amount === 0 && !isTrialSignal)) { skippedRows++; continue; }
    currencies.add(currency);
    charges.push({
      date, description, amount: Math.abs(amount), currency, line: i + 1,
      normalizedMerchant: normalizeMerchant(description),
    });
  }

  charges.sort((a, b) => a.date.getTime() - b.date.getTime() || a.line - b.line);
  return { charges, skippedRows, currencies: [...currencies].sort() };
}

export function parseStatementFile(path: string): ParsedStatement {
  return parseStatement(readFileSync(path, 'utf8'));
}
