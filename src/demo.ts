import { SparseGrep } from "./searcher";

interface ComparativeBenchEntry {
  name: string;
  pattern: string;
  totalFiles: number;
  triCandidates: number;
  triMs: number;
  triSpeedup: string;
  sparseCandidates: number;
  sparseMs: number;
  sparseSpeedup: string;
  fullScanMs: number;
}

async function main() {
  const dir = process.argv[2] || process.cwd();

  console.log(`\n=== fast-grep demo — trigram vs sparse n-gram ===`);
  console.log(`Directory: ${dir}\n`);

  const sg = new SparseGrep(dir);

  console.log("Building indexes...");
  const t0 = performance.now();
  await sg.build();
  const buildTime = performance.now() - t0;

  const triStats = sg.getTrigramStats();
  const sparseStats = sg.getSparseStats();
  console.log(`Indexes built in ${buildTime.toFixed(0)}ms`);
  console.log(`  Trigram:  Files=${triStats.docs}, Trigrams=${triStats.trigrams}, Avg posting=${triStats.avgPostingListSize.toFixed(1)}`);
  console.log(`  Sparse:   Files=${sparseStats.docs}, N-grams=${sparseStats.ngrams}, Avg posting=${sparseStats.avgPostingListSize.toFixed(1)}, Avg len=${sparseStats.avgNgramLength.toFixed(1)}\n`);

  const benchmarks = [
    { name: "Literal short", pattern: "useState" },
    { name: "Regex simple", pattern: "function.*async" },
    { name: "Regex complex", pattern: "import.*from.*react" },
    { name: "Literal long", pattern: "constructor" },
    { name: "Short pattern", pattern: "if" },
  ];

  const results: ComparativeBenchEntry[] = [];

  for (const b of benchmarks) {
    const r = sg.benchmark(b.pattern);
    const triSpeedup = r.fullScanTimeMs / r.trigram.indexedTimeMs;
    const sparseSpeedup = r.fullScanTimeMs / r.sparse.indexedTimeMs;
    results.push({
      name: b.name,
      pattern: b.pattern,
      totalFiles: r.totalFiles,
      triCandidates: r.trigram.candidateFiles,
      triMs: r.trigram.indexedTimeMs,
      triSpeedup: triSpeedup.toFixed(1) + "x",
      sparseCandidates: r.sparse.candidateFiles,
      sparseMs: r.sparse.indexedTimeMs,
      sparseSpeedup: sparseSpeedup.toFixed(1) + "x",
      fullScanMs: r.fullScanTimeMs,
    });
  }

  // Print comparative table
  console.log("Comparative Benchmark: Trigram vs Sparse N-gram");
  console.log("=".repeat(120));
  console.log(
    padR("Name", 16) +
    padR("Pattern", 22) +
    padR("Files", 7) +
    padR("FullScan", 10) +
    " | " +
    padR("TriCands", 9) +
    padR("TriTime", 10) +
    padR("TriSpeed", 9) +
    " | " +
    padR("SpCands", 9) +
    padR("SpTime", 10) +
    padR("SpSpeed", 9)
  );
  console.log("=".repeat(120));

  for (const r of results) {
    console.log(
      padR(r.name, 16) +
      padR(r.pattern, 22) +
      padR(String(r.totalFiles), 7) +
      padR(r.fullScanMs.toFixed(2) + "ms", 10) +
      " | " +
      padR(String(r.triCandidates), 9) +
      padR(r.triMs.toFixed(2) + "ms", 10) +
      padR(r.triSpeedup, 9) +
      " | " +
      padR(String(r.sparseCandidates), 9) +
      padR(r.sparseMs.toFixed(2) + "ms", 10) +
      padR(r.sparseSpeedup, 9)
    );
  }

  console.log("=".repeat(120));

  // Show sample search results
  console.log(`\nSample results for '${benchmarks[0].pattern}':`);
  const searchResults = sg.search(benchmarks[0].pattern);
  for (const r of searchResults.slice(0, 5)) {
    console.log(`  ${r.file}:${r.line}: ${r.content.trim()}`);
  }
  if (searchResults.length > 5) {
    console.log(`  ... and ${searchResults.length - 5} more matches`);
  }
}

function padR(s: string, len: number): string {
  return s.length >= len ? s.substring(0, len) : s + " ".repeat(len - s.length);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
