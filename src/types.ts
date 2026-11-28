/** Canonical transaction after parsing. */
export interface Charge {
  date: Date;
  description: string;
  /** Positive magnitude of money out (we store |amount|). */
  amount: number;
  currency: string;
  line: number;
  normalizedMerchant: string;
}

export interface ParsedStatement {
  charges: Charge[];
  skippedRows: number;
  currencies: string[];
}

export interface Cadence {
  label: 'monthly' | 'quarterly' | 'annual' | 'irregular';
  medianIntervalDays: number;
}

export interface Subscription {
  merchant: string;
  /** Canonical key used for grouping; same as merchant after normalization. */
  key: string;
  charges: Charge[];
  score: number;
  breakdown: {
    amountStability: number;
    intervalRegularity: number;
    nameSimilarity: number;
  };
  cadence: Cadence;
  meanAmount: number;
  monthlyEquivalent: number;
  annualCost: number;
  /** Inclusive date range of the cluster. */
  firstDate: Date;
  lastDate: Date;
}

export interface PriceHike {
  merchant: string;
  oldMedian: number;
  newMedian: number;
  delta: number;
  percent: number;
  key: string;
}

export interface DuplicateGroup {
  merchant: string;
  keys: string[];
  combinedAnnualCost: number;
  reason: string;
}

export interface TrialAlert {
  merchant: string;
  key: string;
  trialDate: Date;
  estimatedConversion: Date;
  daysUntil: number;
  status: 'imminent' | 'already-converted';
}

export type ActionKind = 'trial' | 'hike' | 'duplicate' | 'subscription';

export interface Action {
  kind: ActionKind;
  merchant: string;
  reason: string;
  annualCost: number;
  nextStep: string;
  /** Approximate next charge date, used for reminders. */
  nextCharge?: Date;
  rule: string;
}

export interface Report {
  asOf: Date;
  annualLeak: number;
  verdict: string;
  subscriptions: Subscription[];
  duplicates: DuplicateGroup[];
  hikes: PriceHike[];
  trials: TrialAlert[];
  actions: Action[];
  parsed: {
    totalRows: number;
    skippedRows: number;
    currencies: string[];
  };
}
