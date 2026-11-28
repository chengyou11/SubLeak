# SubLeak Charge-Recognition Spec (v1)

> This is the human-readable rulebook. The detector implements this document;
> every flag in the report must be traceable to a rule below. Edit the spec,
> re-run the tests, and the agent stays accountable to the rules — not the
> other way around.

## 0. Scope & safety boundary

- Input: a **sanitized / mock** bank statement CSV. No credentials, no account
  numbers, no network calls, no movement of money, no financial advice.
- Output: an *Annual Leak Report* — a single-line verdict, a cancellation
  checklist, calendar reminders, and a Halloween-themed HTML page.
- SubLeak is an insights toy. It never signs in to a bank, never transfers
  funds, and never stores personal data outside the local machine.

## 1. Input schema

A CSV with a header row. Column aliases (case-insensitive, trimmed):

| Canonical | Aliases |
| --- | --- |
| `date` | date, posted date, transaction date, posted |
| `description` | description, merchant, name, memo, payee, details |
| `amount` | amount, value, charge, debit |
| `currency` | currency, curr, ccy (optional, default `USD`) |

- `date` must parse as `YYYY-MM-DD` (ISO) or `MM/DD/YYYY`.
- `amount` is the signed transaction amount: **negative = money out**
  (a charge). Positive amounts (salary, refunds, deposits) are ignored.
- Rows with unparseable dates/amounts or empty descriptions are skipped and
  counted as `skippedRows` in the report.

## 2. Merchant normalization

 messy strings like `AMZN*MKTP US`, `AMAZON.CA`, `AMZ*Prime` must collapse to
 one merchant key. Normalization steps, in order:

1. Lowercase, Unicode-NFKD, strip diacritics.
2. Remove store/terminal noise: `US`, `CA`, `ONLINE`, `WEB`, `POS`, `PURCHASE`,
   `RECURRING`, `PAYMENT`, `BILLING`, `SUBSCRIPTION`, `AUTH`, `STORE`, `COM`,
   `WWW`, `THE`, `INC`, `LLC`, `LTD`, `SQ`, `STRIPE`, `#` and digits that look
   like terminal IDs (4+ consecutive digits).
3. Strip punctuation except `+` and `.`; collapse whitespace.
4. Apply the alias table (substring match, **globally longest matcher wins**
   so `amazon prime` beats the generic `amazon`). Canonical aliases shipped
   in v1:

   | Canonical | Matchers |
   | --- | --- |
   | Netflix | netflix |
   | Spotify | spotify |
   | Amazon Prime | amz prime, amazon prime, amzn prime, prime video |
   | Amazon Marketplace | amzn mktp, amazon mk, amazon.com, amzn mk, amazon mktp, amzn, amazon |
   | Adobe Creative Cloud | adobe, adobe cc |
   | Google One | google one, google storage |
   | iCloud | icloud, apple cloud |
   | Notion | notion labs, notion.so |
   | ChatGPT Plus | openai, chatgpt |
   | Dropbox | dropbox |
   | GitHub | github |
   | Figma | figma |
   | Disney+ | disney |
   | HBO Max | hbo max, max streaming |
   | NYTimes | nytimes, new york times |
   | Peloton | peloton |
   | Planet Fitness | planet fitness |

5. If no alias matches, use the cleaned description as the key.

## 3. What counts as a subscription (cadence detection)

Group charges by normalized merchant. Within each group, sort by date and
cluster charges whose dates are within **75 days** of the previous charge in
the same cluster (tolerates a missed month). If two adjacent charges are
within **10 days**, split alternating charges into parallel streams — these
are duplicate subscriptions (§5), not one irregular stream.

For each cluster with **at least 2 charges**, compute a weighted confidence:

```
score = w1 * amount_stability + w2 * interval_regularity + w3 * name_similarity
```

with `w1 = 0.5`, `w2 = 0.35`, `w3 = 0.15` (sum = 1).

- `amount_stability` = `1 - min(1, stddev / max(|mean|, 1))` — but amounts
  within a **±3% FX tolerance band** are treated as identical (a $0.03 wobble
  is not a price hike).
- `interval_regularity` = `1 - min(1, stddev(intervals) / max(mean interval, 1))`.
- `name_similarity` = fraction of descriptions in the cluster sharing the
  same normalized merchant key (after step 2).
- A cluster is a **subscription** if `score >= 0.70`.
- A single charge is **not** a subscription.

### Exclusions (never subscriptions, regardless of score)

- Salary / payroll: `salary`, `payroll`, `employer`, `direct deposit`, `paycheck`
- Rent / mortgage / landlord: `rent`, `mortgage`, `landlord`, `lease payment`
- Transfers between own accounts: `transfer`, `venmo`, `zelle`, `wire`
- Refunds and reversals (positive amounts are already ignored; negative
  descriptions containing `refund`, `reversal`, `chargeback` are excluded)
- One-off purchases: merchants with a single charge, or clusters whose median
  interval is < 20 days or > 400 days.
- Zero-amount rows are retained only as **trial signals** (§7); they never
  enter subscription math.

### Cadence label

| Median interval | Label |
| --- | --- |
| 20–45 days | monthly |
| 80–100 days | quarterly |
| 330–400 days | annual |
| anything else within bounds | irregular |

## 4. Annual leak calculation

For each subscription cluster:

- `monthlyEquivalent` = `mean(|amount|) * (30.44 / medianIntervalDays)`.
- `annualCost` = `mean(|amount|) * (365.25 / medianIntervalDays)`.
- `annualLeak` = sum of `annualCost` across all subscription clusters —
  **this is the single number in the verdict**.
- Report is rounded to whole currency units for the headline, cents kept in
  the detail table.

## 5. Duplicate subscriptions

Two clusters are duplicates when they share the same canonical merchant AND
either:

- their charge dates overlap in time (clusters' date ranges intersect), or
- their combined median intervals are both monthly (≤45d) and they were
  charged within 10 days of each other at least once.

Each duplicate group is listed once in the cancellation checklist with a
"keep one, cancel the rest" action.

## 6. Silent price hikes

Within a subscription cluster, compare the first half of charges to the
second half by median absolute amount. A **price hike** is flagged when:

```
newMedian > oldMedian * 1.05   AND   newMedian - oldMedian > 0.50
```

The FX tolerance band (±3%) is already applied in step 3 before this check,
so a $0.03 wobble is never a hike. Report the delta in absolute and percent
terms. Requires at least 4 charges.

## 7. Free trials about to auto-convert

A charge is a **trial** if its description contains `trial`, `free trial`,
`introductory`, or `$0.00` / `0.00`. For a trial with a subsequent charge from
the same merchant within 40 days, estimate the conversion date as
`trialDate + medianInterval` and flag it if it falls within the next
**30 days** from the report's as-of date. If the trial already converted
(the subsequent charge exists), flag it as "already converted — cancel now".

## 8. Verdict one-liner

```
You're on track to silently lose $1,284 this year; cancel these 3 first.
```

- Amount = rounded `annualLeak`.
- "these N first" = number of priority actions (duplicates + hikes +
  imminent trials), capped at 3 in the headline.
- If `annualLeak == 0`, the verdict is: "No leaks detected. The vampires are
  starving."

## 9. Cancellation checklist & reminders

- Priority order: (1) imminent/active trials, (2) price hikes, (3) duplicate
  subscriptions, (4) remaining subscriptions sorted by annual cost desc.
- Each action has: merchant, reason, annual cost, and a suggested next step.
Plans with no charge in the last 60 days are marked *lapsed* and get no
reminder — verify cancellation instead of projecting a stale date.
- Calendar reminders (`.ics`): one event per dated action, scheduled 3 days
  before the estimated next charge, with a `VALARM` 1 day before.

## 10. Report surfaces

- Terminal: compact Markdown-ish table + verdict.
- Markdown file: full report with explainability note naming the spec rule
  for each flag.
- Halloween HTML page: dark purple/orange palette, bats, cobwebs, dripping
  headline, "vampire" meter bars, card grid — pure static HTML/CSS, no JS
  dependencies, safe to open offline.

## 11. Determinism

Given the same CSV and as-of date, output must be byte-identical. No wall-clock
calls inside detection; `asOf` is an explicit CLI option (default: today,
passed in once from the CLI boundary).
