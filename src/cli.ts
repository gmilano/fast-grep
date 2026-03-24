import * as fs from "fs";
import * as path from "path";
import { FastGrep, SparseGrep } from "./searcher";
import { PersistentSparseIndex } from "./persistent-index";

type AlgoMode = "trigram" | "sparse" | "both";

async function main() {
  const args = process.argv.slice(2);
  const subcommand = args[0];

  if (subcommand === "index") {
    await runIndex(args.slice(1));
  } else if (subcommand === "search") {
    await runSearch(args.slice(1));
  } else {
    // Legacy mode: no subcommand
    await runLegacy(args);
  }
}

async function runIndex(args: string[]) {
  let output = ".fast-grep";
  const positional: string[] = [];

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--output" || args[i] === "-o") {
      output = args[++i];
    } else if (args[i] === "--help" || args[i] === "-h") {
      console.log("Usage: fast-grep index <dir> [--output .fast-grep]");
      return;
    } else {
      positional.push(args[i]);
    }
  }

  const dir = positional[0] || ".";
  const outputPath = path.resolve(output);

  console.log(`Building persistent index for: ${path.resolve(dir)}`);
  console.log(`Output: ${outputPath}`);

  const idx = new PersistentSparseIndex();
  const start = performance.now();
  await idx.build(dir, outputPath);
  const elapsed = performance.now() - start;
  console.log(`Build time: ${elapsed.toFixed(0)}ms`);
}

async function runSearch(args: string[]) {
  let indexPath = "";
  let bench = false;
  const positional: string[] = [];

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--index" || args[i] === "-i") {
      indexPath = args[++i];
    } else if (args[i] === "--bench") {
      bench = true;
    } else if (args[i] === "--help" || args[i] === "-h") {
      console.log("Usage: fast-grep search [--bench] [--index <path>] <pattern> [dir]");
      return;
    } else {
      positional.push(args[i]);
    }
  }

  if (positional.length < 1) {
    console.error("Error: pattern required");
    console.log("Usage: fast-grep search [--bench] [--index <path>] <pattern> [dir]");
    process.exit(1);
  }

  const pattern = positional[0];
  const dir = positional[1] || ".";

  // Auto-detect index if not specified
  if (!indexPath) {
    indexPath = findIndexDir(dir);
  }

  if (bench) {
    await runBenchmark(pattern, dir, indexPath);
  } else if (indexPath) {
    await runPersistentSearch(pattern, dir, indexPath);
  } else {
    // Fallback: in-memory sparse search
    const sg = new SparseGrep(dir);
    console.log(`Building in-memory index for: ${dir}`);
    const buildStart = performance.now();
    await sg.build();
    console.log(`Index built in ${(performance.now() - buildStart).toFixed(0)}ms`);
    const results = sg.search(pattern);
    for (const r of results) {
      console.log(`${r.file}:${r.line}: ${r.content}`);
    }
    console.log(`\n${results.length} matches found.`);
  }
}

async function runPersistentSearch(pattern: string, dir: string, indexPath: string) {
  const idx = new PersistentSparseIndex();
  const loadStart = performance.now();
  await idx.load(indexPath);
  const loadTime = performance.now() - loadStart;

  const searchStart = performance.now();
  const candidates = idx.search(pattern);
  const searchTime = performance.now() - searchStart;

  // Verify candidates against actual file content
  const meta = idx.getMeta()!;
  const regex = new RegExp(pattern);
  let matchCount = 0;

  for (const file of candidates) {
    const fullPath = path.join(meta.rootDir, file);
    try {
      const content = fs.readFileSync(fullPath, "utf-8");
      const lines = content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (regex.test(lines[i])) {
          console.log(`${file}:${i + 1}: ${lines[i]}`);
          matchCount++;
        }
      }
    } catch {
      // file may have been deleted
    }
  }

  console.log(`\n${matchCount} matches in ${candidates.length} candidate files.`);
  console.log(`Load: ${loadTime.toFixed(1)}ms | Search: ${searchTime.toFixed(2)}ms | Total: ${(loadTime + searchTime).toFixed(1)}ms`);
  idx.close();
}

async function runBenchmark(pattern: string, dir: string, indexPath: string) {
  const resolvedDir = path.resolve(dir);
  console.log(`Benchmark: "${pattern}" in ${resolvedDir}\n`);

  // --- 1. Persistent index (if available) ---
  if (indexPath) {
    const idx = new PersistentSparseIndex();

    const loadStart = performance.now();
    await idx.load(indexPath);
    const loadTime = performance.now() - loadStart;

    const searchStart = performance.now();
    const candidates = idx.search(pattern);
    const searchTime = performance.now() - searchStart;

    const meta = idx.getMeta()!;

    // Verify matches
    const regex = new RegExp(pattern);
    const verifyStart = performance.now();
    let matchCount = 0;
    for (const file of candidates) {
      try {
        const content = fs.readFileSync(path.join(meta.rootDir, file), "utf-8");
        for (const line of content.split("\n")) {
          if (regex.test(line)) matchCount++;
        }
      } catch {}
    }
    const verifyTime = performance.now() - verifyStart;

    console.log("--- Persistent Index ---");
    console.log(`  Load time:     ${loadTime.toFixed(1)}ms`);
    console.log(`  Index lookup:  ${searchTime.toFixed(2)}ms`);
    console.log(`  Verify:        ${verifyTime.toFixed(1)}ms`);
    console.log(`  Total:         ${(loadTime + searchTime + verifyTime).toFixed(1)}ms`);
    console.log(`  Candidates:    ${candidates.length} files`);
    console.log(`  Matches:       ${matchCount}`);
    console.log(`  Index docs:    ${meta.docs}`);
    idx.close();
  } else {
    console.log("--- Persistent Index ---");
    console.log("  (no persistent index found)\n");
  }

  // --- 2. In-memory sparse index ---
  const sg = new SparseGrep(resolvedDir);
  const buildStart = performance.now();
  await sg.build();
  const buildTime = performance.now() - buildStart;

  const inMemStart = performance.now();
  const sparseResults = sg.search(pattern);
  const inMemTime = performance.now() - inMemStart;

  console.log("\n--- In-Memory Sparse Index ---");
  console.log(`  Build time:    ${buildTime.toFixed(0)}ms`);
  console.log(`  Search time:   ${inMemTime.toFixed(2)}ms`);
  console.log(`  Total:         ${(buildTime + inMemTime).toFixed(1)}ms`);
  console.log(`  Matches:       ${sparseResults.length}`);

  // --- 3. Full scan ---
  const scanStart = performance.now();
  const scanResults = sg.searchFullScan(pattern);
  const scanTime = performance.now() - scanStart;

  console.log("\n--- Full Scan ---");
  console.log(`  Scan time:     ${scanTime.toFixed(1)}ms`);
  console.log(`  Matches:       ${scanResults.length}`);

  // Speedups
  if (indexPath) {
    console.log("\n--- Speedup ---");
    console.log(`  Persistent vs full scan: shown above`);
  }
  console.log(`  In-memory vs full scan:  ${(scanTime / inMemTime).toFixed(1)}x (search only)`);
}

function findIndexDir(startDir: string): string {
  let dir = path.resolve(startDir);
  for (let i = 0; i < 10; i++) {
    const candidate = path.join(dir, ".fast-grep");
    if (fs.existsSync(path.join(candidate, "index.meta"))) {
      return candidate;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return "";
}

// --- Legacy mode (original CLI behavior) ---
async function runLegacy(args: string[]) {
  let bench = false;
  let showStats = false;
  let noIndex = false;
  let algo: AlgoMode = "both";
  const positional: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--bench") bench = true;
    else if (arg === "--stats") showStats = true;
    else if (arg === "--no-index") noIndex = true;
    else if (arg === "--algo") {
      const val = args[++i];
      if (val === "trigram" || val === "sparse" || val === "both") {
        algo = val;
      } else {
        console.error(`Invalid --algo value: ${val}. Use trigram|sparse|both`);
        process.exit(1);
      }
    } else if (arg === "--help" || arg === "-h") {
      printUsage();
      process.exit(0);
    } else positional.push(arg);
  }

  if (positional.length < 1) {
    printUsage();
    process.exit(1);
  }

  const pattern = positional[0];
  const dir = positional[1] || ".";

  if (algo === "both" && bench) {
    const sg = new SparseGrep(dir);
    console.log(`Building indexes for: ${dir}`);
    const buildStart = performance.now();
    await sg.build();
    const buildTime = performance.now() - buildStart;
    console.log(`Indexes built in ${buildTime.toFixed(0)}ms`);

    if (showStats) {
      const triStats = sg.getTrigramStats();
      const sparseStats = sg.getSparseStats();
      console.log("\nTrigram index stats:");
      console.log(`  Documents: ${triStats.docs}`);
      console.log(`  Trigrams:  ${triStats.trigrams}`);
      console.log(`  Avg posting list: ${triStats.avgPostingListSize.toFixed(1)}`);
      console.log("\nSparse n-gram index stats:");
      console.log(`  Documents: ${sparseStats.docs}`);
      console.log(`  N-grams:   ${sparseStats.ngrams}`);
      console.log(`  Avg posting list: ${sparseStats.avgPostingListSize.toFixed(1)}`);
      console.log(`  Avg n-gram length: ${sparseStats.avgNgramLength.toFixed(1)}`);
    }

    const result = sg.benchmark(pattern);
    console.log("\nComparative benchmark:");
    console.log(`  Pattern:         ${pattern}`);
    console.log(`  Total files:     ${result.totalFiles}`);
    console.log(`  Full scan:       ${result.fullScanTimeMs.toFixed(2)}ms`);
    console.log("  --- Trigram ---");
    console.log(`  Candidates:      ${result.trigram.candidateFiles} (${((result.trigram.candidateFiles / result.totalFiles) * 100).toFixed(1)}%)`);
    console.log(`  Index lookup:    ${result.trigram.indexTimeMs.toFixed(2)}ms`);
    console.log(`  Total search:    ${result.trigram.indexedTimeMs.toFixed(2)}ms`);
    console.log(`  Speedup:         ${(result.fullScanTimeMs / result.trigram.indexedTimeMs).toFixed(1)}x`);
    console.log("  --- Sparse N-gram ---");
    console.log(`  Candidates:      ${result.sparse.candidateFiles} (${((result.sparse.candidateFiles / result.totalFiles) * 100).toFixed(1)}%)`);
    console.log(`  Index lookup:    ${result.sparse.indexTimeMs.toFixed(2)}ms`);
    console.log(`  Total search:    ${result.sparse.indexedTimeMs.toFixed(2)}ms`);
    console.log(`  Speedup:         ${(result.fullScanTimeMs / result.sparse.indexedTimeMs).toFixed(1)}x`);
    return;
  }

  if (algo === "sparse") {
    const sg = new SparseGrep(dir);
    console.log(`Building sparse index for: ${dir}`);
    const buildStart = performance.now();
    await sg.build();
    console.log(`Index built in ${(performance.now() - buildStart).toFixed(0)}ms`);

    if (showStats) {
      const stats = sg.getSparseStats();
      console.log("\nSparse n-gram index stats:");
      console.log(`  Documents: ${stats.docs}`);
      console.log(`  N-grams:   ${stats.ngrams}`);
      console.log(`  Avg posting list: ${stats.avgPostingListSize.toFixed(1)}`);
      console.log(`  Avg n-gram length: ${stats.avgNgramLength.toFixed(1)}`);
    }

    const results = noIndex ? sg.searchFullScan(pattern) : sg.search(pattern);
    for (const r of results) {
      console.log(`${r.file}:${r.line}: ${r.content}`);
    }
    console.log(`\n${results.length} matches found.`);
    return;
  }

  const fgInstance = new FastGrep(dir);
  console.log(`Building index for: ${dir}`);
  const buildStart = performance.now();
  await fgInstance.build();
  const buildTime = performance.now() - buildStart;
  console.log(`Index built in ${buildTime.toFixed(0)}ms`);

  if (showStats) {
    const stats = fgInstance.getStats();
    console.log("\nIndex stats:");
    console.log(`  Documents: ${stats.docs}`);
    console.log(`  Trigrams:  ${stats.trigrams}`);
    console.log(`  Avg posting list size: ${stats.avgPostingListSize.toFixed(1)}`);
  }

  if (bench) {
    const result = fgInstance.benchmark(pattern);
    console.log("\nBenchmark results:");
    console.log(`  Pattern: ${pattern}`);
    console.log(`  Total files:     ${result.totalFiles}`);
    console.log(`  Candidate files: ${result.candidateFiles} (${((result.candidateFiles / result.totalFiles) * 100).toFixed(1)}%)`);
    console.log(`  Index lookup:    ${result.indexTimeMs.toFixed(2)}ms`);
    console.log(`  Indexed search:  ${result.indexedTimeMs.toFixed(2)}ms`);
    console.log(`  Full scan:       ${result.fullScanTimeMs.toFixed(2)}ms`);
    console.log(`  Speedup:         ${(result.fullScanTimeMs / result.indexedTimeMs).toFixed(1)}x`);
    return;
  }

  const results = noIndex ? fgInstance.searchFullScan(pattern) : fgInstance.search(pattern);
  for (const r of results) {
    console.log(`${r.file}:${r.line}: ${r.content}`);
  }
  console.log(`\n${results.length} matches found.`);
}

function printUsage() {
  console.log("Usage:");
  console.log("  fast-grep index <dir> [--output .fast-grep]          Build persistent index");
  console.log("  fast-grep search [--bench] [--index <path>] <pat> [dir]  Search with index");
  console.log("  fast-grep [options] <pattern> [dir]                  Legacy in-memory mode");
  console.log("");
  console.log("Options (legacy mode):");
  console.log("  --algo <trigram|sparse|both>  Algorithm to use (default: both)");
  console.log("  --bench      Benchmark mode");
  console.log("  --stats      Show index statistics");
  console.log("  --no-index   Force full scan without index");
  console.log("  -h, --help   Show this help");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
