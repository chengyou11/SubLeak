import type { Report } from './types.js';

const money = (n: number, currency = 'USD') =>
  `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function renderTerminal(r: Report): string {
  const out: string[] = [];
  out.push('');
  out.push('  🧛  SubLeak — Annual Leak Report');
  out.push('  ' + '═'.repeat(58));
  out.push(`  ${r.verdict}`);
  out.push('');
  out.push(`  Subscriptions found: ${r.subscriptions.length}   |   Annual leak: ${money(r.annualLeak)}`);
  out.push(`  Rows: ${r.parsed.totalRows} (${r.parsed.skippedRows} skipped)   |   As of: ${r.asOf.toISOString().slice(0, 10)}`);
  out.push('');
  if (r.subscriptions.length) {
    out.push('  MERCHANT                 CADENCE     ANNUAL   CONFIDENCE');
    out.push('  ' + '─'.repeat(58));
    for (const s of r.subscriptions.slice(0, 20)) {
      out.push(`  ${s.merchant.padEnd(24)} ${s.cadence.label.padEnd(11)} ${money(s.annualCost).padStart(9)}   ${(s.score * 100).toFixed(0)}%`);
    }
    out.push('');
  }
  out.push('  CANCELLATION CHECKLIST');
  out.push('  ' + '─'.repeat(58));
  r.actions.forEach((a, i) => {
    out.push(`  ${i + 1}. [${a.kind.toUpperCase()}] ${a.merchant} — ${a.reason}`);
    out.push(`     → ${a.nextStep}`);
  });
  if (!r.actions.length) out.push('  Nothing to cancel. Stay vigilant.');
  out.push('');
  out.push('  ⚠  Sandbox data only. No real accounts, no money moved, no financial advice.');
  out.push('');
  return out.join('\n');
}

export function renderMarkdown(r: Report): string {
  const out: string[] = [
    '# 🧛 SubLeak — Annual Leak Report', '',
    `> ${r.verdict}`, '',
    `- **As of:** ${r.asOf.toISOString().slice(0, 10)}`,
    `- **Annual leak:** ${money(r.annualLeak)}`,
    `- **Subscriptions:** ${r.subscriptions.length}`,
    `- **Rows:** ${r.parsed.totalRows} parsed, ${r.parsed.skippedRows} skipped (income / malformed)`,
    `- **Currencies:** ${r.parsed.currencies.join(', ') || 'n/a'}`, '',
    '## Detected subscriptions', '',
    '| Merchant | Cadence | Mean charge | Monthly | Annual | Confidence | Rule |',
    '| --- | --- | ---: | ---: | ---: | ---: | --- |',
  ];
  for (const s of r.subscriptions) {
    out.push(`| ${escapeMd(s.merchant)} | ${s.cadence.label} (${s.cadence.medianIntervalDays}d) | ${money(s.meanAmount)} | ${money(s.monthlyEquivalent)} | ${money(s.annualCost)} | ${(s.score * 100).toFixed(0)}% §3 |`);
  }
  out.push('', `> **Annual leak total:** ${money(r.annualLeak)} — sum of annual cost above (Spec §4).`, '');

  if (r.hikes.length) {
    out.push('## Silent price hikes (Spec §6)', '', '| Merchant | Old | New | Delta |', '| --- | ---: | ---: | ---: |');
    for (const h of r.hikes) out.push(`| ${escapeMd(h.merchant)} | ${money(h.oldMedian)} | ${money(h.newMedian)} | +${money(h.delta)} (+${h.percent}%) |`);
    out.push('');
  }
  if (r.duplicates.length) {
    out.push('## Duplicate subscriptions (Spec §5)', '');
    for (const d of r.duplicates) out.push(`- **${escapeMd(d.merchant)}** — ${d.reason} Combined ${money(d.combinedAnnualCost)}/yr.`);
    out.push('');
  }
  if (r.trials.length) {
    out.push('## Trials about to convert (Spec §7)', '');
    for (const t of r.trials) {
      out.push(`- **${escapeMd(t.merchant)}** — ${t.status === 'already-converted' ? 'already converted' : `converts in ${t.daysUntil}d`} on ${t.estimatedConversion.toISOString().slice(0, 10)}.`);
    }
    out.push('');
  }

  out.push('## Cancellation checklist', '');
  r.actions.forEach((a, i) => {
    out.push(`${i + 1}. **${escapeMd(a.merchant)}** — ${escapeMd(a.reason)} *(source: ${a.rule})*`);
    out.push(`   - ${escapeMd(a.nextStep)}`);
  });
  out.push('', '## Calendar reminders', '');
  const reminded = r.actions.filter((a) => a.nextCharge);
  if (!reminded.length) out.push('No dated reminders needed.');
  for (const a of reminded) out.push(`- ${a.merchant}: ${a.nextCharge!.toISOString().slice(0, 10)} (see ` + '`reminders.ics`).');
  out.push('', '---', '', '*SubLeak runs entirely on sandbox data. No credentials, no transfers, no financial advice.*', '');
  return out.join('\n');
}

function escapeMd(s: string): string {
  return s.replace(/([|*_`])/g, '\\$1');
}

/** Spec §9 — one VEVENT per dated action, VALARM 1 day before. */
export function renderIcs(r: Report): string {
  const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SubLeak//Annual Leak Report//EN',
    'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
  ];
  for (const a of r.actions.filter((x) => x.nextCharge)) {
    const start = new Date(a.nextCharge!.getTime() - 3 * 86_400_000);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${slug(a.merchant)}-${fmt(start)}@subleak.local`,
      `DTSTAMP:${fmt(r.asOf)}`,
      `DTSTART;VALUE=DATE:${fmt(start).slice(0, 8)}`,
      `SUMMARY:Cancel or review ${escapeIcs(a.merchant)} before next charge`,
      `DESCRIPTION:${escapeIcs(a.nextStep)} (${escapeIcs(a.rule)})`,
      'BEGIN:VALARM', 'TRIGGER:-P1D', 'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcs(a.merchant)} charges tomorrow`, 'END:VALARM',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR', '');
  return lines.join('\r\n');
}

function escapeIcs(s: string): string {
  return s.replace(/([,;\\])/g, '\\$1').replace(/\n/g, '\\n');
}
function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
