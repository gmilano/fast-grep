/**
 * Sparse n-gram extraction using local maxima of bigram weights.
 * Inspired by Cursor/ClickHouse/GitHub Code Search approach.
 *
 * The idea: split text at positions where bigram weight is a local maximum.
 * Rare bigrams (high weight) act as natural boundaries, producing n-grams
 * that are more discriminative than fixed-length trigrams.
 */

import { bigramWeight, DEFAULT_FREQ_TABLE } from "./frequency-table";

/**
 * Compute bigram weights for every consecutive pair in the text.
 * Returns an array of length text.length - 1.
 */
function computeWeights(text: string, freqTable: Map<string, number>): number[] {
  const weights: number[] = [];
  for (let i = 0; i < text.length - 1; i++) {
    weights.push(bigramWeight(text.substring(i, i + 2), freqTable));
  }
  return weights;
}

/**
 * Find all local maxima positions in the weights array.
 * A position i is a local maximum if weights[i] >= weights[i-1] and weights[i] >= weights[i+1].
 * First and last positions are always considered boundaries.
 */
function findLocalMaxima(weights: number[]): number[] {
  if (weights.length === 0) return [];
  if (weights.length === 1) return [0];

  const maxima: number[] = [0]; // first position is always a boundary

  for (let i = 1; i < weights.length - 1; i++) {
    if (weights[i] >= weights[i - 1] && weights[i] >= weights[i + 1]) {
      maxima.push(i);
    }
  }

  maxima.push(weights.length - 1); // last position is always a boundary
  return maxima;
}

/**
 * Extract all sparse n-grams from text.
 * Each n-gram spans between consecutive local maxima boundaries.
 * Used at INDEX time to capture all possible n-grams.
 */
export function extractSparseNgrams(
  text: string,
  freqTable: Map<string, number> = DEFAULT_FREQ_TABLE,
): string[] {
  if (text.length < 2) return text.length === 1 ? [text] : [];

  const weights = computeWeights(text, freqTable);
  const maxima = findLocalMaxima(weights);

  const ngrams: string[] = [];
  const seen = new Set<string>();

  // Generate n-grams between all pairs of consecutive maxima
  for (let i = 0; i < maxima.length - 1; i++) {
    const start = maxima[i];
    // The n-gram goes from position start to position end+1 (inclusive of the boundary char)
    const end = maxima[i + 1] + 2; // +2 because bigram at position j covers chars j and j+1
    const ngram = text.substring(start, Math.min(end, text.length));
    if (ngram.length >= 2 && !seen.has(ngram)) {
      seen.add(ngram);
      ngrams.push(ngram);
    }
  }

  return ngrams;
}

/**
 * Extract covering sparse n-grams — minimal set that covers the entire text.
 * Used at QUERY time to minimize index lookups while still covering the pattern.
 *
 * Strategy: greedily pick the longest n-grams that cover uncovered positions.
 */
export function extractCoveringSparseNgrams(
  text: string,
  freqTable: Map<string, number> = DEFAULT_FREQ_TABLE,
): string[] {
  if (text.length < 2) return text.length === 1 ? [text] : [];

  const weights = computeWeights(text, freqTable);
  const maxima = findLocalMaxima(weights);

  // Build all candidate n-grams with their position ranges
  const candidates: { ngram: string; start: number; end: number }[] = [];
  for (let i = 0; i < maxima.length - 1; i++) {
    const start = maxima[i];
    const end = Math.min(maxima[i + 1] + 2, text.length);
    const ngram = text.substring(start, end);
    if (ngram.length >= 2) {
      candidates.push({ ngram, start, end });
    }
  }

  if (candidates.length === 0) return [text];

  // Greedy covering: pick longest candidates that cover uncovered positions
  // Sort by length descending, then by start position
  candidates.sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start);

  const covered = new Uint8Array(text.length);
  const result: string[] = [];

  for (const c of candidates) {
    // Check if this candidate covers any uncovered position
    let coversNew = false;
    for (let j = c.start; j < c.end; j++) {
      if (!covered[j]) {
        coversNew = true;
        break;
      }
    }
    if (coversNew) {
      result.push(c.ngram);
      for (let j = c.start; j < c.end; j++) {
        covered[j] = 1;
      }
    }
  }

  return result;
}
