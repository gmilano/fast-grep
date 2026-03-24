import { extractSparseNgrams, extractCoveringSparseNgrams } from "./sparse-ngram";
import { DEFAULT_FREQ_TABLE } from "./frequency-table";

export class SparseNgramIndex {
  private index: Map<string, Set<string>> = new Map();
  private docCount = 0;
  private freqTable: Map<string, number>;

  constructor(freqTable: Map<string, number> = DEFAULT_FREQ_TABLE) {
    this.freqTable = freqTable;
  }

  addDocument(id: string, content: string): void {
    const ngrams = extractSparseNgrams(content, this.freqTable);
    for (const ngram of ngrams) {
      let postingList = this.index.get(ngram);
      if (!postingList) {
        postingList = new Set();
        this.index.set(ngram, postingList);
      }
      postingList.add(id);
    }
    this.docCount++;
  }

  search(pattern: string): string[] {
    const ngrams = extractCoveringSparseNgrams(pattern, this.freqTable);

    if (ngrams.length === 0) {
      return this.allDocIds();
    }

    let candidates: Set<string> | null = null;

    for (const ngram of ngrams) {
      const docs = this.index.get(ngram);
      if (!docs) {
        return []; // n-gram not in any doc — no matches
      }
      if (candidates === null) {
        candidates = new Set(docs);
      } else {
        for (const id of candidates) {
          if (!docs.has(id)) {
            candidates.delete(id);
          }
        }
      }
      if (candidates.size === 0) return [];
    }

    return candidates ? Array.from(candidates) : [];
  }

  stats(): { docs: number; ngrams: number; avgPostingListSize: number; avgNgramLength: number } {
    let totalPostings = 0;
    let totalNgramLen = 0;
    for (const [ngram, postingList] of this.index) {
      totalPostings += postingList.size;
      totalNgramLen += ngram.length;
    }
    const ngramCount = this.index.size;
    return {
      docs: this.docCount,
      ngrams: ngramCount,
      avgPostingListSize: ngramCount > 0 ? totalPostings / ngramCount : 0,
      avgNgramLength: ngramCount > 0 ? totalNgramLen / ngramCount : 0,
    };
  }

  private allDocIds(): string[] {
    const allIds = new Set<string>();
    for (const postingList of this.index.values()) {
      for (const id of postingList) {
        allIds.add(id);
      }
    }
    return Array.from(allIds);
  }
}
