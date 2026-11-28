import { SPEC } from './spec-constants.js';

/** Spec §2 — deterministic merchant normalization. */
export function normalizeMerchant(raw: string): string {
  let s = raw.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

  // Step 2: drop store/terminal noise words and 4+ digit terminal IDs.
  s = s.replace(/\d{4,}/g, ' ');
  for (const word of SPEC.noiseWords) {
    s = s.replace(new RegExp(`\\b${word}\\b`, 'g'), ' ');
  }

  // Step 3: punctuation (keep + and .), collapse whitespace.
  s = s.replace(/[^a-z0-9+.\s]/g, ' ').replace(/\s+/g, ' ').trim();

  // Step 4: match specific aliases before generic ones — globally longest
  // matcher wins (e.g. "amz prime" before the bare "amzn" marketplace key).
  const candidates: { canonical: string; matcher: string }[] = [];
  for (const { canonical, matchers } of SPEC.aliases) {
    for (const matcher of matchers) candidates.push({ canonical, matcher });
  }
  candidates.sort((a, b) => b.matcher.length - a.matcher.length);
  for (const c of candidates) {
    if (s.includes(c.matcher)) return c.canonical;
  }
  return s;
}

/** Name similarity: fraction of descriptions resolving to the same key. */
export function nameSimilarity(descriptions: string[], key: string): number {
  if (descriptions.length === 0) return 0;
  const hits = descriptions.filter((d) => normalizeMerchant(d) === key).length;
  return hits / descriptions.length;
}
