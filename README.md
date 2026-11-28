# 🧛 SubLeak — The Subscription Vampire Detector

> *"You're on track to silently lose $1,742 this year; cancel these 3 first."*

Banking apps give you rows, not verdicts. SubLeak turns a sanitized bank
statement CSV into one actionable sentence: recurring charges clustered by
merchant, duplicate subscriptions, silent price hikes, and free trials about
to auto-convert — plus a cancellation checklist, `.ics` reminders, and a
Halloween-themed report page.

**Safety boundary:** sandbox data only. No credentials, no bank logins, no
money movement, no financial advice. Everything runs locally.

## Preview

![SubLeak Halloween Annual Leak Report](docs-preview.svg)

*Generated from `data/sample-statement.csv` with `npm run report`. The page shows the one-line verdict, vampire meter cards, and explainable flags (each linked to SPEC.md rules).*

## Quick start

```bash
npm install
npm run dev -- report --input data/sample-statement.csv --as-of 2026-01-25 --out report
```

Open `report/report.html` for the Halloween report, `report/report.md` for the
explainable breakdown, and import `report/reminders.ics` into your calendar.

```
Usage: subleak report --input statement.csv [options]

  -i, --input <file>   CSV statement (required)
  -o, --out <dir>      Write report.md, report.html, reminders.ics
      --as-of <date>   Override today for deterministic runs (YYYY-MM-DD)
      --json           Print raw report JSON
  -h, --help           Show help
```

### CSV format

Header row with `date`, `description`, `amount` (negative = money out);
`currency` is optional. Aliases are accepted — see [SPEC.md](SPEC.md#1-input-schema).
Positive amounts (salary, refunds) are ignored.

```csv
Date,Description,Amount,Currency
2025-01-05,AMZN*MKTP US,-12.99,USD
2025-02-05,Netflix.com,-15.49,USD
```

## How it works

A boring, auditable pipeline: **parse CSV → detect cadence → normalize merchants
→ render report**. The rules live in **[SPEC.md](SPEC.md)** — every flag in the
report names the spec section it came from (§3 cadence, §5 duplicates, §6 hikes,
§7 trials). Cadence confidence is a weighted score:

```
score = 0.5 · amount_stability + 0.35 · interval_regularity + 0.15 · name_similarity
```

An FX tolerance band (±3%) keeps a $0.03 wobble from looking like a price hike.
Salary, rent, transfers and refunds are excluded by name. Annual and quarterly
plans are handled alongside monthly ones.

## Development

```bash
npm test          # 20 Node built-in tests, no test dependencies
npm run typecheck # strict TypeScript
npm run build     # ESM output in dist/
```

Zero runtime dependencies; dev deps are only TypeScript and tsx.

## What's next

- Multi-currency normalization (currently reports the currencies present but
  assumes a single unit for the headline number)
- Family-plan dedupe and generated cancellation scripts
- `kiro specify`-style command to generate a charge-recognition spec from
  plain English, then run statements against it
- Browser extension that scans a billing page in one click
