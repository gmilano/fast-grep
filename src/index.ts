import { extractTrigrams, decomposeRegex } from "./trigram";

export class TrigramIndex {
  private index: Map<string, Set<string>> = new Map();
  private docCount = 0;

  addDocument(id: string, content: string): void {
    const trigrams = extractTrigrams(content);
    for (const tri of trigrams) {
      let postingList = this.index.get(tri);
      if (!postingList) {
        postingList = new Set();
        this.index.set(tri, postingList);
      }
      postingList.add(id);
    }
    this.docCount++;
  }

  search(pattern: string): string[] {
    const { required, optional } = decomposeRegex(pattern);

    // No trigrams extractable — fallback to all docs
    if (required.length === 0 && optional.length === 0) {
      return this.allDocIds();
    }

    let candidates: Set<string> | null = null;

    // Required trigrams: AND all of them
    if (required.length > 0) {
      for (const trigramGroup of required) {
        for (const tri of trigramGroup) {
          const docs = this.index.get(tri);
          if (!docs) {
            return []; // trigram not in any doc — no matches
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
      }
    }

    // Optional trigrams: OR branches, then intersect with required
    if (optional.length > 0) {
      const orCandidates = new Set<string>();
      for (const branch of optional) {
        // Each branch: AND its trigrams
        let branchCandidates: Set<string> | null = null;
        for (const tri of branch) {
          const docs = this.index.get(tri);
          if (!docs) {
            branchCandidates = new Set();
            break;
          }
          if (branchCandidates === null) {
            branchCandidates = new Set(docs);
          } else {
            for (const id of branchCandidates) {
              if (!docs.has(id)) {
                branchCandidates.delete(id);
              }
            }
          }
        }
        if (branchCandidates) {
          for (const id of branchCandidates) {
            orCandidates.add(id);
          }
        }
      }

      if (candidates === null) {
        candidates = orCandidates;
      } else {
        for (const id of candidates) {
          if (!orCandidates.has(id)) {
            candidates.delete(id);
          }
        }
      }
    }

    return candidates ? Array.from(candidates) : [];
  }

  stats(): { docs: number; trigrams: number; avgPostingListSize: number } {
    let totalPostings = 0;
    for (const postingList of this.index.values()) {
      totalPostings += postingList.size;
    }
    const trigramCount = this.index.size;
    return {
      docs: this.docCount,
      trigrams: trigramCount,
      avgPostingListSize: trigramCount > 0 ? totalPostings / trigramCount : 0,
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
