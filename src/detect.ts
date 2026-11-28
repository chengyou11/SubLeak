import type {
  Action, Charge, DuplicateGroup, ParsedStatement, PriceHike, Report,
  Subscription, TrialAlert, Cadence,
} from './types.js';
import { SPEC } from './spec-constants.js';
import { nameSimilarity } from './normalize.js';

const DAY = 86_400_000;
const days = (a: Date, b: Date) => Math.abs(a.getTime() - b.getTime()) / DAY;

function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}
function stddev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
}
function median(xs: number[]): number {
  if (!xs.length) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Spec §2/§3: collapse charges within FX tolerance before stability math. */
function fxAdjusted(amounts: number[]): number[] {
  const base = median(amounts);
  return amounts.map((a) => (Math.abs(a - base) <= base * SPEC.fxTolerance ? base : a));
}

function isExcluded(key: string): boolean {
  const s = key.toLowerCase();
  return Object.values(SPEC.exclusions).some((words) => words.some((w) => s.includes(w)));
}

/**
 * Spec §3 + §5: group charges into recurring streams. Two charges within
 * 10 days of each other at the same merchant are treated as *parallel*
 * subscriptions (duplicate detection), not as one irregular stream.
 */
function clusterCharges(charges: Charge[]): Charge[][] {
  const blocks: Charge[][] = [];
  let block: Charge[] = [];
  for (const c of charges) {
    if (block.length) {
      const gap = days(c.date, block[block.length - 1].date);
      const establishedCadence = (gap >= SPEC.annualRange[0] && gap <= SPEC.annualRange[1]) ||
        (gap >= SPEC.quarterlyRange[0] && gap <= SPEC.quarterlyRange[1]);
      if (gap > SPEC.clusterGapDays && !establishedCadence) {
        blocks.push(block);
        block = [];
      }
    }
    block.push(c);
  }
  if (block.length) blocks.push(block);

  const result: Charge[][] = [];
  for (const b of blocks) {
    const hasParallel = b.slice(1).some((c, i) => days(c.date, b[i].date) <= 10);
    if (!hasParallel || b.length < 4) { result.push(b); continue; }
    const streams: Charge[][] = [[], []];
    b.forEach((c, i) => streams[i % 2].push(c));
    if (streams.every((s) => s.length >= 3)) result.push(...streams);
    else result.push(b);
  }
  return result;
}

function cadenceLabel(interval: number): Cadence['label'] {
  if (interval <= SPEC.monthlyMaxDays) return 'monthly';
  if (interval >= SPEC.quarterlyRange[0] && interval <= SPEC.quarterlyRange[1]) return 'quarterly';
  if (interval >= SPEC.annualRange[0] && interval <= SPEC.annualRange[1]) return 'annual';
  return 'irregular';
}

function buildSubscription(cluster: Charge[], key: string): Subscription | null {
  if (cluster.length < 2) return null;
  // Spec §3 exclusions apply to raw descriptions — normalization can map
  // e.g. "Refund Amazon" onto the "Amazon Marketplace" alias.
  if (cluster.some((c) => isExcluded(c.description.toLowerCase()))) return null;

  const amounts = fxAdjusted(cluster.map((c) => c.amount));
  const avgAmount = mean(amounts);
  const amountStability = 1 - Math.min(1, stddev(amounts) / Math.max(avgAmount, 1));
  const intervals = cluster.slice(1).map((c, i) => days(c.date, cluster[i].date));
  const avgInterval = mean(intervals);
  const intervalRegularity = intervals.length
    ? 1 - Math.min(1, stddev(intervals) / Math.max(avgInterval, 1)) : 0;
  const nameSim = nameSimilarity(cluster.map((c) => c.description), key);
  const score = SPEC.weights.amount * amountStability +
    SPEC.weights.interval * intervalRegularity + SPEC.weights.name * nameSim;
  const medianInterval = median(intervals);
  if (score < SPEC.minScore) return null;
  if (medianInterval < SPEC.minIntervalDays || medianInterval > SPEC.maxIntervalDays) return null;

  return {
    merchant: key, key, charges: cluster, score: round(score, 4),
    breakdown: {
      amountStability: round(amountStability, 4),
      intervalRegularity: round(intervalRegularity, 4),
      nameSimilarity: round(nameSim, 4),
    },
    cadence: { label: cadenceLabel(medianInterval), medianIntervalDays: round(medianInterval, 2) },
    meanAmount: round(avgAmount, 2),
    monthlyEquivalent: round(avgAmount * (30.44 / medianInterval), 2),
    annualCost: round(avgAmount * (365.25 / medianInterval), 2),
    firstDate: cluster[0].date, lastDate: cluster[cluster.length - 1].date,
  };
}

function round(n: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

/** Spec §5: overlapping / near-simultaneous monthly charges at same merchant. */
function findDuplicates(subs: Subscription[]): DuplicateGroup[] {
  const byMerchant = new Map<string, Subscription[]>();
  for (const s of subs) {
    const arr = byMerchant.get(s.merchant) ?? [];
    arr.push(s);
    byMerchant.set(s.merchant, arr);
  }
  const groups: DuplicateGroup[] = [];
  for (const [merchant, items] of byMerchant) {
    if (items.length < 2) continue;
    let duplicate = false;
    for (let i = 0; i < items.length && !duplicate; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i], b = items[j];
        const overlap = a.firstDate <= b.lastDate && b.firstDate <= a.lastDate;
        const near = a.cadence.label === 'monthly' && b.cadence.label === 'monthly' &&
          a.charges.some((c) => b.charges.some((d) => days(c.date, d.date) <= 10));
        if (overlap || near) { duplicate = true; break; }
      }
    }
    if (duplicate) groups.push({
      merchant, keys: items.map((s) => s.key),
      combinedAnnualCost: round(items.reduce((sum, s) => sum + s.annualCost, 0), 2),
      reason: 'Overlapping or near-simultaneous charges at the same merchant (Spec §5)',
    });
  }
  return groups;
}

/** Spec §6: ±3% FX band already applied; require >5% and >$0.50. */
function findHikes(subs: Subscription[]): PriceHike[] {
  const hikes: PriceHike[] = [];
  for (const s of subs) {
    if (s.charges.length < 4) continue;
    const amounts = fxAdjusted(s.charges.map((c) => c.amount));
    const half = Math.floor(amounts.length / 2);
    const oldMedian = median(amounts.slice(0, half));
    const newMedian = median(amounts.slice(half));
    const delta = round(newMedian - oldMedian, 2);
    if (newMedian > oldMedian * SPEC.hikeMinRatio && delta > SPEC.hikeMinDelta) {
      hikes.push({
        merchant: s.merchant, key: s.key,
        oldMedian: round(oldMedian, 2), newMedian: round(newMedian, 2),
        delta, percent: round((delta / oldMedian) * 100, 1),
      });
    }
  }
  return hikes;
}

/** Spec §7: trial + subsequent charge within 40 days → conversion estimate. */
function findTrials(charges: Charge[], subs: Subscription[], asOf: Date): TrialAlert[] {
  const alerts: TrialAlert[] = [];
  const byMerchant = new Map<string, Charge[]>();
  for (const c of charges) {
    const arr = byMerchant.get(c.normalizedMerchant) ?? [];
    arr.push(c);
    byMerchant.set(c.normalizedMerchant, arr);
  }
  for (const [key, list] of byMerchant) {
    const trials = list.filter((c) => SPEC.trialMarkers.some((m) => c.description.toLowerCase().includes(m)));
    for (const trial of trials) {
      const interval = subs.find((s) => s.key === key)?.cadence.medianIntervalDays ?? 30;
      const estimated = new Date(trial.date.getTime() + interval * DAY);
      const converted = list.some((c) => c !== trial &&
        c.date > trial.date && days(c.date, trial.date) <= SPEC.trialWindowDays && c.amount > trial.amount);
      const daysUntil = Math.ceil((estimated.getTime() - asOf.getTime()) / DAY);
      if (converted) {
        alerts.push({ merchant: key, key, trialDate: trial.date, estimatedConversion: estimated, daysUntil, status: 'already-converted' });
      } else if (daysUntil >= 0 && daysUntil <= SPEC.imminentDays) {
        alerts.push({ merchant: key, key, trialDate: trial.date, estimatedConversion: estimated, daysUntil, status: 'imminent' });
      }
    }
  }
  return alerts.sort((a, b) => a.daysUntil - b.daysUntil);
}

function buildActions(report: Omit<Report, 'actions' | 'verdict' | 'annualLeak'>, annualLeak: number): Action[] {
  const actions: Action[] = [];
  for (const t of report.trials) {
    actions.push({
      kind: 'trial', merchant: t.merchant,
      reason: t.status === 'already-converted'
        ? `Free trial already converted on ${t.estimatedConversion.toISOString().slice(0, 10)}`
        : `Free trial auto-converts in ${t.daysUntil} day(s)`,
      annualCost: 0,
      nextStep: `Cancel ${t.merchant} before ${t.estimatedConversion.toISOString().slice(0, 10)}`,
      nextCharge: t.estimatedConversion, rule: 'Spec §7',
    });
  }
  for (const h of report.hikes) {
    actions.push({
      kind: 'hike', merchant: h.merchant,
      reason: `Silent price hike: $${h.oldMedian} → $${h.newMedian} (+${h.percent}%)`,
      annualCost: 0, nextStep: `Check ${h.merchant} billing or downgrade the plan`, rule: 'Spec §6',
    });
  }
  for (const d of report.duplicates) {
    actions.push({
      kind: 'duplicate', merchant: d.merchant, reason: d.reason,
      annualCost: d.combinedAnnualCost,
      nextStep: `Keep one ${d.merchant} plan, cancel the rest`, rule: 'Spec §5',
    });
  }
  const handled = new Set(actions.map((a) => a.merchant));
  for (const s of [...report.subscriptions].sort((a, b) => b.annualCost - a.annualCost)) {
    if (handled.has(s.merchant)) continue;
    handled.add(s.merchant);
    const anchor = new Date(Math.max(s.lastDate.getTime(), report.asOf.getTime()));
    const next = new Date(anchor.getTime() + s.cadence.medianIntervalDays * DAY);
    const lapsed = s.lastDate.getTime() < report.asOf.getTime() - 60 * DAY;
    actions.push({
      kind: 'subscription', merchant: s.merchant,
      reason: lapsed
        ? `${s.cadence.label} plan appears lapsed since ${s.lastDate.toISOString().slice(0, 10)}`
        : `${s.cadence.label} recurring charge, confidence ${(s.score * 100).toFixed(0)}%`,
      annualCost: s.annualCost,
      nextStep: lapsed
        ? `Verify ${s.merchant} is actually cancelled — no recent charges`
        : `Review or cancel ${s.merchant} (next charge ≈ ${next.toISOString().slice(0, 10)})`,
      nextCharge: lapsed ? undefined : next, rule: 'Spec §3/§4',
    });
  }
  void annualLeak;
  return actions;
}

export function detect(parsed: ParsedStatement, asOf: Date): Report {
  const grouped = new Map<string, Charge[]>();
  for (const c of parsed.charges) {
    if (c.amount === 0) continue; // trial signals are not charges (Spec §7)
    const arr = grouped.get(c.normalizedMerchant) ?? [];
    arr.push(c);
    grouped.set(c.normalizedMerchant, arr);
  }
  const subscriptions: Subscription[] = [];
  for (const [key, charges] of grouped) {
    for (const cluster of clusterCharges(charges)) {
      const sub = buildSubscription(cluster, key);
      if (sub) subscriptions.push(sub);
    }
  }
  subscriptions.sort((a, b) => b.annualCost - a.annualCost);
  const duplicates = findDuplicates(subscriptions);
  const hikes = findHikes(subscriptions);
  const trials = findTrials(parsed.charges, subscriptions, asOf);
  const annualLeak = round(subscriptions.reduce((sum, s) => sum + s.annualCost, 0), 2);
  const base = {
    asOf, subscriptions, duplicates, hikes, trials,
    parsed: {
      totalRows: parsed.charges.length + parsed.skippedRows,
      skippedRows: parsed.skippedRows, currencies: parsed.currencies,
    },
  };
  const actions = buildActions(base, annualLeak);
  const priorityCount = actions.filter((a) => a.kind !== 'subscription').length;
  const verdict = annualLeak === 0
    ? 'No leaks detected. The vampires are starving.'
    : `You're on track to silently lose $${Math.round(annualLeak).toLocaleString('en-US')} this year; ` +
      (priorityCount ? `cancel these ${Math.min(priorityCount, 3)} first.` : 'review the checklist below.');
  return { ...base, annualLeak, verdict, actions };
}
