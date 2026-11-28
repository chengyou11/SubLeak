import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseStatement, parseCsvRows, parseDate, parseAmount } from '../src/csv.ts';
import { normalizeMerchant } from '../src/normalize.ts';
import { detect } from '../src/detect.ts';
import { renderMarkdown, renderIcs, renderTerminal } from '../src/render.ts';
import { renderHtml } from '../src/html.ts';
import type { Charge } from '../src/types.ts';

const DAY = 86_400_000;
const asOf = new Date('2026-01-25T00:00:00Z');
const iso = (d: Date) => d.toISOString().slice(0, 10);

function charge(date: string, desc: string, amount: number): Charge {
  return {
    date: new Date(`${date}T00:00:00Z`), description: desc, amount: Math.abs(amount),
    currency: 'USD', line: 0, normalizedMerchant: normalizeMerchant(desc),
  };
}

function charges(desc: string, dates: string[], amounts: number[]): Charge[] {
  return dates.map((d, i) => charge(d, desc, amounts[i] ?? amounts[amounts.length - 1]));
}

function run(cs: Charge[]) {
  return detect({ charges: cs.slice().sort((a, b) => a.date.getTime() - b.date.getTime()), skippedRows: 0, currencies: ['USD'] }, asOf);
}

// ---------- Parser (Spec §1) ----------

test('CSV parser handles quotes, escaped quotes and CRLF', () => {
  const rows = parseCsvRows('a,b\r\n"x, y","he said ""hi"""\r\n');
  assert.deepEqual(rows, [['a', 'b'], ['x, y', 'he said "hi"']]);
});

test('dates parse as ISO and US format; invalid dates rejected', () => {
  assert.equal(iso(parseDate('2025-02-03')!), '2025-02-03');
  assert.equal(iso(parseDate('02/03/2025')!), '2025-02-03');
  assert.equal(parseDate('2025-02-30'), null);
  assert.equal(parseDate('garbage'), null);
});

test('amount parser handles currency symbols, commas and signs', () => {
  assert.equal(parseAmount(' $1,234.56 '), 1234.56);
  assert.equal(parseAmount('-12.99'), -12.99);
  assert.equal(parseAmount('nope'), null);
});

test('statement parser ignores income, malformed rows and accepts aliases', () => {
  const csv = `Posted Date,Merchant,Value,CCY\n2025-01-01,Netflix,-15.49,USD\n2025-01-02,Salary Inc,5000.00,USD\n2025-01-03,Spotify,-10.99,USD\nbad,Spotify,-10.99,USD`;
  const p = parseStatement(csv);
  assert.equal(p.charges.length, 2);
  assert.equal(p.skippedRows, 2);
  assert.equal(p.charges[0].normalizedMerchant, 'Netflix');
});

// ---------- Normalization (Spec §2) ----------

test('messy merchant strings collapse to one key', () => {
  for (const raw of ['AMZN*MKTP US', 'AMAZON.CA', 'AMZ*Prime', 'Amazon.com']) {
    const key = normalizeMerchant(raw);
    assert.ok(['Amazon Marketplace', 'Amazon Prime'].includes(key), `${raw} → ${key}`);
  }
  assert.equal(normalizeMerchant('AMZN*MKTP US'), 'Amazon Marketplace');
  assert.equal(normalizeMerchant('AMZ*Prime monthly'), 'Amazon Prime');
  assert.equal(normalizeMerchant('SPOTIFY USA'), 'Spotify');
  assert.equal(normalizeMerchant('ADOBE * CREATIVE CLOUD'), 'Adobe Creative Cloud');
});

test('longest matcher wins: amazon prime is not marketplace', () => {
  assert.equal(normalizeMerchant('AMAZON PRIME'), 'Amazon Prime');
  assert.equal(normalizeMerchant('amazon prime video'), 'Amazon Prime');
});

// ---------- Subscription detection (Spec §3) ----------

test('monthly recurring charges form a subscription with high confidence', () => {
  const dates = Array.from({ length: 8 }, (_, i) => `2025-${String(i + 1).padStart(2, '0')}-05`);
  const r = run(charges('Netflix', dates, dates.map(() => 15.49)));
  assert.equal(r.subscriptions.length, 1);
  assert.equal(r.subscriptions[0].merchant, 'Netflix');
  assert.equal(r.subscriptions[0].cadence.label, 'monthly');
  assert.ok(r.subscriptions[0].score >= 0.9);
  assert.ok(Math.abs(r.subscriptions[0].annualCost - 15.49 * 12) < 10);
});

test('a single charge is never a subscription', () => {
  assert.equal(run([charge('2025-01-05', 'Netflix', 15.49)]).subscriptions.length, 0);
});

test('salary, rent, transfers and refunds are excluded', () => {
  const excluded = ['PAYROLL ACME', 'Rent landlord', 'Venmo transfer', 'Refund Amazon'];
  for (const desc of excluded) {
    const dates = Array.from({ length: 6 }, (_, i) => `2025-${String(i + 1).padStart(2, '0')}-05`);
    assert.equal(run(charges(desc, dates, dates.map(() => 100))).subscriptions.length, 0, desc);
  }
});

test('FX wobble of 3% does not create a price hike', () => {
  const dates = Array.from({ length: 8 }, (_, i) => `2025-${String(i + 1).padStart(2, '0')}-05`);
  const amounts = dates.map((_, i) => (i < 4 ? 10 : 10.25)); // 2.5%
  assert.equal(run(charges('Spotify', dates, amounts)).hikes.length, 0);
});

test('10% price hike is detected by Spec §6', () => {
  const dates = Array.from({ length: 8 }, (_, i) => `2025-${String(i + 1).padStart(2, '0')}-05`);
  const amounts = dates.map((_, i) => (i < 4 ? 10 : 11.5));
  const r = run(charges('Spotify', dates, amounts));
  assert.equal(r.hikes.length, 1);
  assert.equal(r.hikes[0].merchant, 'Spotify');
  assert.ok(r.hikes[0].percent > 9);
});

test('annual and quarterly plans get correct cadence labels', () => {
  const annual = run(charges('Dropbox', ['2022-01-15', '2023-01-15', '2024-01-15', '2025-01-15'], [120, 120, 120, 120]));
  assert.equal(annual.subscriptions[0].cadence.label, 'annual');
  const quarterly = run(charges('Figma', ['2025-01-15', '2025-04-15', '2025-07-15', '2025-10-15'], [45, 45, 45, 45]));
  assert.equal(quarterly.subscriptions[0].cadence.label, 'quarterly');
});

// ---------- Duplicates (Spec §5) ----------

test('two parallel monthly plans at same merchant are duplicates', () => {
  const a = charges('APPLE ICLOUD PLUS', ['2025-01-15', '2025-02-15', '2025-03-15', '2025-04-15', '2025-05-15'], [1.99, 1.99, 1.99, 1.99, 1.99]);
  const b = charges('ICLOUD STORAGE', ['2025-01-17', '2025-02-17', '2025-03-17', '2025-04-17', '2025-05-17'], [2.99, 2.99, 2.99, 2.99, 2.99]);
  const r = run([...a, ...b]);
  assert.equal(r.duplicates.length, 1);
  assert.equal(r.duplicates[0].merchant, 'iCloud');
});

// ---------- Trials (Spec §7) ----------

test('imminent free trial produces a trial action and a reminder', () => {
  const trial = charge('2026-01-10', 'Notion free trial', 0);
  const sub = charges('Notion', ['2025-10-10', '2025-11-10', '2025-12-10'], [10, 10, 10]);
  const r = run([trial, ...sub]);
  assert.ok(r.trials.some((t) => t.merchant === 'Notion' && t.status === 'imminent'));
  assert.ok(r.actions.some((a) => a.kind === 'trial' && a.nextCharge));
});

test('trial with subsequent charge is flagged as already converted', () => {
  const trial = charge('2025-08-15', 'Apple iCloud Free Trial', 0);
  const sub = charges('iCloud', ['2025-09-01', '2025-10-01', '2025-11-01'], [2.99, 2.99, 2.99]);
  const r = run([trial, ...sub]);
  assert.ok(r.trials.some((t) => t.status === 'already-converted'));
});

// ---------- Verdict & rendering (Spec §8–§10) ----------

test('verdict shows rounded annual leak and priority count', () => {
  const dates = Array.from({ length: 6 }, (_, i) => `2025-${String(i + 1).padStart(2, '0')}-05`);
  const r = run(charges('Netflix', dates, dates.map(() => 15.49)));
  assert.match(r.verdict, /silently lose \$1[0-9]{2} this year/);
  assert.match(r.verdict, /review the checklist below\./); // no priority flags → no "cancel these N first"
});

test('empty report has the starving-vampires verdict', () => {
  assert.equal(run([]).verdict, 'No leaks detected. The vampires are starving.');
});

test('outputs are deterministic and contain key surfaces', () => {
  const dates = Array.from({ length: 6 }, (_, i) => iso(new Date(asOf.getTime() - (5 - i) * 30 * DAY)));
  const r = run(charges('Netflix', dates, dates.map(() => 15.49)));
  const md1 = renderMarkdown(r), md2 = renderMarkdown(r);
  assert.equal(md1, md2);
  assert.match(md1, /Annual Leak Report/);
  assert.match(md1, /Spec §3/);
  assert.match(renderTerminal(r), /CANCELLATION CHECKLIST/);
  assert.match(renderHtml(r), /SubLeak/);
  assert.match(renderHtml(r), /--bg:#120a1c/); // Halloween palette
  const ics = renderIcs(r);
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /BEGIN:VALARM/);
  assert.match(ics, /TRIGGER:-P1D/);
});

test('HTML escapes merchant names to avoid injection', () => {
  const dates = Array.from({ length: 6 }, (_, i) => `2025-${String(i + 1).padStart(2, '0')}-05`);
  const cs = charges('<script>alert(1)</script>', dates, dates.map(() => 10));
  cs.forEach((c) => { c.normalizedMerchant = '<script>alert(1)</script>'; });
  const html = renderHtml(run(cs));
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;'));
});

test('full sample statement exercises every flag type', () => {
  const parsed = parseStatement(readFileSync('data/sample-statement.csv', 'utf8'));
  const r = detect(parsed, asOf);
  assert.ok(r.subscriptions.length >= 8);
  assert.ok(r.hikes.length >= 1);
  assert.ok(r.duplicates.length >= 1);
  assert.ok(r.trials.length >= 1);
  assert.ok(r.annualLeak > 1000);
  assert.ok(r.actions.length >= 10);
});
