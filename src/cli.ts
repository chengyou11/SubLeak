#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseStatementFile } from './csv.js';
import { detect } from './detect.js';
import { renderTerminal, renderMarkdown, renderIcs } from './render.js';
import { renderHtml } from './html.js';

interface Options {
  input?: string;
  out?: string;
  asOf?: string;
  json?: boolean;
  help?: boolean;
}

function parseArgs(argv: string[]): Options {
  const opts: Options = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === 'report') continue;
    if (a === '--help' || a === '-h') { opts.help = true; continue; }
    if (a === '--json') { opts.json = true; continue; }
    if (a === '--input' || a === '-i') { opts.input = argv[++i]; continue; }
    if (a === '--out' || a === '-o') { opts.out = argv[++i]; continue; }
    if (a === '--as-of') { opts.asOf = argv[++i]; continue; }
    throw new Error(`Unknown argument: ${a}`);
  }
  return opts;
}

const HELP = `
Usage: subleak report --input statement.csv [options]

Turn a sanitized bank CSV into an Annual Leak Report. Sandbox only.

Options:
  -i, --input <file>   CSV statement (required)
  -o, --out <dir>      Write report.md, report.html, reminders.ics here
      --as-of <date>   Override today's date (YYYY-MM-DD) for deterministic runs
      --json           Print raw report JSON instead of the terminal view
  -h, --help           Show this help
`;

export function main(argv: string[] = process.argv.slice(2)): number {
  const opts = parseArgs(argv);
  if (opts.help) { console.log(HELP); return 0; }
  if (!opts.input) { console.error('Error: --input is required.\n' + HELP); return 1; }

  const asOf = opts.asOf ? new Date(`${opts.asOf}T00:00:00Z`) : new Date();
  if (Number.isNaN(asOf.getTime())) { console.error(`Error: invalid --as-of date: ${opts.asOf}`); return 1; }

  const parsed = parseStatementFile(resolve(opts.input));
  const report = detect(parsed, asOf);

  if (opts.json) console.log(JSON.stringify(report, null, 2));
  else console.log(renderTerminal(report));

  if (opts.out) {
    const dir = resolve(opts.out);
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/report.md`, renderMarkdown(report), 'utf8');
    writeFileSync(`${dir}/report.html`, renderHtml(report), 'utf8');
    writeFileSync(`${dir}/reminders.ics`, renderIcs(report), 'utf8');
    console.log(`  📁 Written: ${dir}/report.md, report.html, reminders.ics`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  process.exitCode = main();
}
