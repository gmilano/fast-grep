/**
 * Bigram frequency table for sparse n-gram extraction.
 * Rare bigrams get high weight, frequent bigrams get low weight.
 */

export function buildFrequencyTable(corpus: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  let maxCount = 0;

  for (const text of corpus) {
    for (let i = 0; i < text.length - 1; i++) {
      const bigram = text.substring(i, i + 2);
      const count = (counts.get(bigram) || 0) + 1;
      counts.set(bigram, count);
      if (count > maxCount) maxCount = count;
    }
  }

  // Normalize to 0-1 where 1 = most frequent
  const table = new Map<string, number>();
  if (maxCount > 0) {
    for (const [bigram, count] of counts) {
      table.set(bigram, count / maxCount);
    }
  }

  return table;
}

export function bigramWeight(bigram: string, freqTable: Map<string, number>): number {
  const freq = freqTable.get(bigram);
  if (freq === undefined) return 1.0; // never seen = very specific
  return 1 - freq;
}

// Top ~50 most frequent bigrams in typical TypeScript/JS code, with approximate frequencies
const COMMON_BIGRAMS: [string, number][] = [
  // Very high frequency (0.8-1.0)
  ["e ", 1.00], [" t", 0.95], ["th", 0.93], ["he", 0.91], ["in", 0.90],
  ["er", 0.88], ["on", 0.87], [" a", 0.86], ["re", 0.85], ["st", 0.84],
  ["ti", 0.83], ["te", 0.82], ["en", 0.81], ["or", 0.80],
  // High frequency (0.6-0.8)
  ["is", 0.78], ["es", 0.77], ["it", 0.76], ["ar", 0.75], ["al", 0.74],
  ["at", 0.73], ["an", 0.72], ["as", 0.71], ["ed", 0.70], ["ng", 0.69],
  ["co", 0.68], ["to", 0.67], ["se", 0.66], ["le", 0.65], ["ri", 0.64],
  // Medium frequency (0.4-0.6)
  ["ro", 0.58], ["tu", 0.56], ["rn", 0.54], ["fu", 0.52], ["nc", 0.50],
  ["ct", 0.48], ["io", 0.46], ["ns", 0.44], ["  ", 0.42], ["im", 0.40],
  // Lower frequency (0.2-0.4)
  ["po", 0.38], ["rt", 0.36], ["ex", 0.34], ["lo", 0.32], ["et", 0.30],
  ["un", 0.28], ["pe", 0.26], ["tr", 0.24], ["ne", 0.22], ["de", 0.20],
];

export const DEFAULT_FREQ_TABLE: Map<string, number> = new Map(COMMON_BIGRAMS);
