import * as fs from "fs";
import * as path from "path";
import fg from "fast-glob";
import { TrigramIndex } from "./index";
import { SparseNgramIndex } from "./sparse-index";

export interface SearchResult {
  file: string;
  line: number;
  content: string;
}

export interface BenchmarkResult {
  indexTimeMs: number;
  fullScanTimeMs: number;
  indexedTimeMs: number;
  candidateFiles: number;
  totalFiles: number;
}

export interface ComparativeBenchmarkResult {
  fullScanTimeMs: number;
  trigram: { indexTimeMs: number; indexedTimeMs: number; candidateFiles: number };
  sparse: { indexTimeMs: number; indexedTimeMs: number; candidateFiles: number };
  totalFiles: number;
}

const SKIP_DIRS = ["node_modules", ".git", "dist", ".next", ".cache", "__pycache__", ".venv"];
const BINARY_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".bmp", ".ico", ".svg",
  ".pdf", ".zip", ".tar", ".gz", ".bz2", ".7z", ".rar",
  ".exe", ".dll", ".so", ".dylib", ".o", ".a",
  ".woff", ".woff2", ".ttf", ".eot",
  ".mp3", ".mp4", ".avi", ".mov", ".wav",
  ".pyc", ".class", ".jar",
  ".DS_Store", ".lock",
]);

export class FastGrep {
  private rootDir: string;
  private index: TrigramIndex;
  private files: string[] = [];
  private fileContents: Map<string, string> = new Map();
  private built = false;

  constructor(rootDir: string) {
    this.rootDir = path.resolve(rootDir);
    this.index = new TrigramIndex();
  }

  async build(): Promise<void> {
    const ignorePatterns = SKIP_DIRS.map((d) => `**/${d}/**`);

    const entries = await fg("**/*", {
      cwd: this.rootDir,
      absolute: false,
      dot: false,
      onlyFiles: true,
      ignore: ignorePatterns,
    });

    this.files = [];
    let indexed = 0;

    for (const entry of entries) {
      const ext = path.extname(entry).toLowerCase();
      if (BINARY_EXTENSIONS.has(ext)) continue;

      const fullPath = path.join(this.rootDir, entry);
      try {
        const content = fs.readFileSync(fullPath, "utf-8");
        // Skip files that look binary (contain null bytes)
        if (content.includes("\0")) continue;

        this.files.push(entry);
        this.fileContents.set(entry, content);
        this.index.addDocument(entry, content);
        indexed++;

        if (indexed % 500 === 0) {
          process.stderr.write(`\r  Indexed ${indexed} files...`);
        }
      } catch {
        // Skip unreadable files
      }
    }

    if (indexed >= 500) {
      process.stderr.write(`\r  Indexed ${indexed} files.    \n`);
    }

    this.built = true;
  }

  search(pattern: string): SearchResult[] {
    if (!this.built) throw new Error("Index not built. Call build() first.");

    const candidates = this.index.search(pattern);
    const regex = new RegExp(pattern);
    const results: SearchResult[] = [];

    for (const file of candidates) {
      const content = this.fileContents.get(file);
      if (!content) continue;

      const lines = content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (regex.test(lines[i])) {
          results.push({ file, line: i + 1, content: lines[i] });
        }
      }
    }

    return results;
  }

  searchFullScan(pattern: string): SearchResult[] {
    if (!this.built) throw new Error("Index not built. Call build() first.");

    const regex = new RegExp(pattern);
    const results: SearchResult[] = [];

    for (const file of this.files) {
      const content = this.fileContents.get(file);
      if (!content) continue;

      const lines = content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (regex.test(lines[i])) {
          results.push({ file, line: i + 1, content: lines[i] });
        }
      }
    }

    return results;
  }

  benchmark(pattern: string): BenchmarkResult {
    if (!this.built) throw new Error("Index not built. Call build() first.");

    // Measure indexed search
    const t0 = performance.now();
    const candidates = this.index.search(pattern);
    const indexTimeMs = performance.now() - t0;

    // Measure full grep on candidates (indexed path)
    const t1 = performance.now();
    const regex = new RegExp(pattern);
    for (const file of candidates) {
      const content = this.fileContents.get(file);
      if (!content) continue;
      const lines = content.split("\n");
      for (const line of lines) {
        regex.test(line);
      }
    }
    const indexedTimeMs = performance.now() - t1 + indexTimeMs;

    // Measure full scan
    const t2 = performance.now();
    const regex2 = new RegExp(pattern);
    for (const file of this.files) {
      const content = this.fileContents.get(file);
      if (!content) continue;
      const lines = content.split("\n");
      for (const line of lines) {
        regex2.test(line);
      }
    }
    const fullScanTimeMs = performance.now() - t2;

    return {
      indexTimeMs: +indexTimeMs.toFixed(2),
      fullScanTimeMs: +fullScanTimeMs.toFixed(2),
      indexedTimeMs: +indexedTimeMs.toFixed(2),
      candidateFiles: candidates.length,
      totalFiles: this.files.length,
    };
  }

  getStats() {
    return this.index.stats();
  }

  getTotalFiles() {
    return this.files.length;
  }
}

export class SparseGrep {
  private rootDir: string;
  private sparseIndex: SparseNgramIndex;
  private trigramIndex: TrigramIndex;
  private files: string[] = [];
  private fileContents: Map<string, string> = new Map();
  private built = false;

  constructor(rootDir: string) {
    this.rootDir = path.resolve(rootDir);
    this.sparseIndex = new SparseNgramIndex();
    this.trigramIndex = new TrigramIndex();
  }

  async build(): Promise<void> {
    const ignorePatterns = SKIP_DIRS.map((d) => `**/${d}/**`);

    const entries = await fg("**/*", {
      cwd: this.rootDir,
      absolute: false,
      dot: false,
      onlyFiles: true,
      ignore: ignorePatterns,
    });

    this.files = [];
    let indexed = 0;

    for (const entry of entries) {
      const ext = path.extname(entry).toLowerCase();
      if (BINARY_EXTENSIONS.has(ext)) continue;

      const fullPath = path.join(this.rootDir, entry);
      try {
        const content = fs.readFileSync(fullPath, "utf-8");
        if (content.includes("\0")) continue;

        this.files.push(entry);
        this.fileContents.set(entry, content);
        this.sparseIndex.addDocument(entry, content);
        this.trigramIndex.addDocument(entry, content);
        indexed++;

        if (indexed % 500 === 0) {
          process.stderr.write(`\r  Indexed ${indexed} files...`);
        }
      } catch {
        // Skip unreadable files
      }
    }

    if (indexed >= 500) {
      process.stderr.write(`\r  Indexed ${indexed} files.    \n`);
    }

    this.built = true;
  }

  search(pattern: string): SearchResult[] {
    if (!this.built) throw new Error("Index not built. Call build() first.");

    const candidates = this.sparseIndex.search(pattern);
    const regex = new RegExp(pattern);
    const results: SearchResult[] = [];

    for (const file of candidates) {
      const content = this.fileContents.get(file);
      if (!content) continue;

      const lines = content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (regex.test(lines[i])) {
          results.push({ file, line: i + 1, content: lines[i] });
        }
      }
    }

    return results;
  }

  searchFullScan(pattern: string): SearchResult[] {
    if (!this.built) throw new Error("Index not built. Call build() first.");

    const regex = new RegExp(pattern);
    const results: SearchResult[] = [];

    for (const file of this.files) {
      const content = this.fileContents.get(file);
      if (!content) continue;

      const lines = content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (regex.test(lines[i])) {
          results.push({ file, line: i + 1, content: lines[i] });
        }
      }
    }

    return results;
  }

  benchmark(pattern: string): ComparativeBenchmarkResult {
    if (!this.built) throw new Error("Index not built. Call build() first.");

    const regex = new RegExp(pattern);

    // Trigram path
    const t0 = performance.now();
    const triCandidates = this.trigramIndex.search(pattern);
    const triIndexTime = performance.now() - t0;

    const t1 = performance.now();
    for (const file of triCandidates) {
      const content = this.fileContents.get(file);
      if (!content) continue;
      for (const line of content.split("\n")) regex.test(line);
    }
    const triIndexedTime = performance.now() - t1 + triIndexTime;

    // Sparse path
    const t2 = performance.now();
    const sparseCandidates = this.sparseIndex.search(pattern);
    const sparseIndexTime = performance.now() - t2;

    const t3 = performance.now();
    const regex2 = new RegExp(pattern);
    for (const file of sparseCandidates) {
      const content = this.fileContents.get(file);
      if (!content) continue;
      for (const line of content.split("\n")) regex2.test(line);
    }
    const sparseIndexedTime = performance.now() - t3 + sparseIndexTime;

    // Full scan
    const t4 = performance.now();
    const regex3 = new RegExp(pattern);
    for (const file of this.files) {
      const content = this.fileContents.get(file);
      if (!content) continue;
      for (const line of content.split("\n")) regex3.test(line);
    }
    const fullScanTime = performance.now() - t4;

    return {
      fullScanTimeMs: +fullScanTime.toFixed(2),
      trigram: {
        indexTimeMs: +triIndexTime.toFixed(2),
        indexedTimeMs: +triIndexedTime.toFixed(2),
        candidateFiles: triCandidates.length,
      },
      sparse: {
        indexTimeMs: +sparseIndexTime.toFixed(2),
        indexedTimeMs: +sparseIndexedTime.toFixed(2),
        candidateFiles: sparseCandidates.length,
      },
      totalFiles: this.files.length,
    };
  }

  getSparseStats() {
    return this.sparseIndex.stats();
  }

  getTrigramStats() {
    return this.trigramIndex.stats();
  }

  getTotalFiles() {
    return this.files.length;
  }
}
