import * as fs from "fs";
import * as path from "path";
import fg from "fast-glob";
import { extractTrigrams, decomposeRegex } from "./trigram";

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

interface IndexMeta {
  version: number;
  docs: number;
  trigrams: number;
  rootDir: string;
  builtAt: string;
  fileHashes: { [path: string]: number }; // mtime ms
}

// Entry size in lookup file: hash(4) + offset(4) + length(4) = 12 bytes
const LOOKUP_ENTRY_SIZE = 12;

function hashTrigram(trigram: string): number {
  let h = 0;
  for (let i = 0; i < trigram.length; i++) {
    h = ((h * 31) + trigram.charCodeAt(i)) >>> 0;
  }
  return h;
}

function encodePostingList(docIds: string[]): Buffer {
  const parts: Buffer[] = [];
  for (const id of docIds) {
    const idBuf = Buffer.from(id, "utf-8");
    const entry = Buffer.alloc(2 + idBuf.length);
    entry.writeUInt16LE(idBuf.length, 0);
    idBuf.copy(entry, 2);
    parts.push(entry);
  }
  return Buffer.concat(parts);
}

function decodePostingList(buf: Buffer): string[] {
  const result: string[] = [];
  let pos = 0;
  while (pos < buf.length) {
    const len = buf.readUInt16LE(pos);
    pos += 2;
    result.push(buf.toString("utf-8", pos, pos + len));
    pos += len;
  }
  return result;
}

export class PersistentSparseIndex {
  private meta: IndexMeta | null = null;
  private lookupBuf: Buffer | null = null;
  private postingsFd: number = -1;
  private indexPath: string = "";

  async build(rootDir: string, outputPath: string): Promise<void> {
    rootDir = path.resolve(rootDir);
    fs.mkdirSync(outputPath, { recursive: true });

    const ignorePatterns = SKIP_DIRS.map((d) => `**/${d}/**`);
    const entries = await fg("**/*", {
      cwd: rootDir,
      absolute: false,
      dot: false,
      onlyFiles: true,
      ignore: ignorePatterns,
    });

    // Build in-memory trigram index
    const index = new Map<string, Set<string>>();
    const fileHashes: { [p: string]: number } = {};
    let indexed = 0;

    for (const entry of entries) {
      const ext = path.extname(entry).toLowerCase();
      if (BINARY_EXTENSIONS.has(ext)) continue;

      const fullPath = path.join(rootDir, entry);
      try {
        const stat = fs.statSync(fullPath);
        const content = fs.readFileSync(fullPath, "utf-8");
        if (content.includes("\0")) continue;

        fileHashes[entry] = stat.mtimeMs;
        const trigrams = extractTrigrams(content);
        for (const tri of trigrams) {
          let set = index.get(tri);
          if (!set) {
            set = new Set();
            index.set(tri, set);
          }
          set.add(entry);
        }
        indexed++;

        if (indexed % 500 === 0) {
          process.stderr.write(`\r  Indexed ${indexed} files...`);
        }
      } catch {
        // skip unreadable
      }
    }

    if (indexed >= 500) {
      process.stderr.write(`\r  Indexed ${indexed} files.    \n`);
    }

    // Write .postings and build lookup entries
    const postingsPath = path.join(outputPath, "index.postings");
    const lookupPath = path.join(outputPath, "index.lookup");
    const metaPath = path.join(outputPath, "index.meta");

    const postingsFd = fs.openSync(postingsPath, "w");
    let offset = 0;

    const lookupEntries: { hash: number; offset: number; length: number }[] = [];

    for (const [tri, docIds] of index) {
      const posting = encodePostingList(Array.from(docIds));
      fs.writeSync(postingsFd, posting, 0, posting.length, offset);
      lookupEntries.push({
        hash: hashTrigram(tri),
        offset,
        length: posting.length,
      });
      offset += posting.length;
    }
    fs.closeSync(postingsFd);

    // Sort lookup by hash for binary search
    lookupEntries.sort((a, b) => a.hash - b.hash);

    // Write .lookup
    const lookupBuf = Buffer.alloc(lookupEntries.length * LOOKUP_ENTRY_SIZE);
    for (let i = 0; i < lookupEntries.length; i++) {
      const e = lookupEntries[i];
      const base = i * LOOKUP_ENTRY_SIZE;
      lookupBuf.writeUInt32LE(e.hash, base);
      lookupBuf.writeUInt32LE(e.offset, base + 4);
      lookupBuf.writeUInt32LE(e.length, base + 8);
    }
    fs.writeFileSync(lookupPath, lookupBuf);

    // Write .meta
    const meta: IndexMeta = {
      version: 1,
      docs: indexed,
      trigrams: index.size,
      rootDir,
      builtAt: new Date().toISOString(),
      fileHashes,
    };
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));

    console.log(`Index written: ${indexed} docs, ${index.size} trigrams`);
  }

  async load(indexPath: string): Promise<void> {
    this.indexPath = indexPath;
    const metaPath = path.join(indexPath, "index.meta");
    const lookupPath = path.join(indexPath, "index.lookup");
    const postingsPath = path.join(indexPath, "index.postings");

    this.meta = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
    if (this.meta!.version !== 1) {
      throw new Error(`Unsupported index version: ${this.meta!.version}`);
    }

    this.lookupBuf = fs.readFileSync(lookupPath);
    this.postingsFd = fs.openSync(postingsPath, "r");
  }

  close(): void {
    if (this.postingsFd >= 0) {
      fs.closeSync(this.postingsFd);
      this.postingsFd = -1;
    }
  }

  search(pattern: string): string[] {
    if (!this.lookupBuf || this.postingsFd < 0) {
      throw new Error("Index not loaded. Call load() first.");
    }

    const { required, optional } = decomposeRegex(pattern);

    if (required.length === 0 && optional.length === 0) return [];

    let candidates: Set<string> | null = null;

    // Required trigrams: AND all
    if (required.length > 0) {
      for (const trigramGroup of required) {
        for (const tri of trigramGroup) {
          const hash = hashTrigram(tri);
          const docs = this.lookupPostings(hash);
          if (!docs || docs.length === 0) return [];

          const docSet = new Set(docs);
          if (candidates === null) {
            candidates = docSet;
          } else {
            for (const id of candidates) {
              if (!docSet.has(id)) {
                candidates.delete(id);
              }
            }
          }
          if (candidates.size === 0) return [];
        }
      }
    }

    // Optional trigrams: OR branches
    if (optional.length > 0) {
      const orCandidates = new Set<string>();
      for (const branch of optional) {
        let branchCandidates: Set<string> | null = null;
        for (const tri of branch) {
          const hash = hashTrigram(tri);
          const docs = this.lookupPostings(hash);
          if (!docs || docs.length === 0) {
            branchCandidates = new Set();
            break;
          }
          if (branchCandidates === null) {
            branchCandidates = new Set(docs);
          } else {
            for (const id of branchCandidates) {
              if (!new Set(docs).has(id)) {
                branchCandidates.delete(id);
              }
            }
          }
        }
        if (branchCandidates) {
          for (const id of branchCandidates) orCandidates.add(id);
        }
      }

      if (candidates === null) {
        candidates = orCandidates;
      } else {
        for (const id of candidates) {
          if (!orCandidates.has(id)) candidates.delete(id);
        }
      }
    }

    return candidates ? Array.from(candidates) : [];
  }

  isStale(): boolean {
    if (!this.meta) return true;
    for (const [filePath, savedMtime] of Object.entries(this.meta.fileHashes)) {
      const fullPath = path.join(this.meta.rootDir, filePath);
      try {
        const stat = fs.statSync(fullPath);
        if (stat.mtimeMs !== savedMtime) return true;
      } catch {
        return true; // file deleted
      }
    }
    return false;
  }

  async updateStale(rootDir: string, outputPath: string): Promise<void> {
    await this.build(rootDir, outputPath);
  }

  getMeta(): IndexMeta | null {
    return this.meta;
  }

  private lookupPostings(hash: number): string[] | null {
    const buf = this.lookupBuf!;
    const entryCount = buf.length / LOOKUP_ENTRY_SIZE;

    let lo = 0;
    let hi = entryCount - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const midHash = buf.readUInt32LE(mid * LOOKUP_ENTRY_SIZE);
      if (midHash === hash) {
        return this.readAllForHash(hash, mid);
      } else if (midHash < hash) {
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return null;
  }

  private readAllForHash(hash: number, foundIdx: number): string[] {
    const buf = this.lookupBuf!;
    const entryCount = buf.length / LOOKUP_ENTRY_SIZE;

    let start = foundIdx;
    while (start > 0 && buf.readUInt32LE((start - 1) * LOOKUP_ENTRY_SIZE) === hash) start--;
    let end = foundIdx;
    while (end < entryCount - 1 && buf.readUInt32LE((end + 1) * LOOKUP_ENTRY_SIZE) === hash) end++;

    const allDocs: string[] = [];
    for (let i = start; i <= end; i++) {
      const base = i * LOOKUP_ENTRY_SIZE;
      const offset = buf.readUInt32LE(base + 4);
      const length = buf.readUInt32LE(base + 8);

      const postingBuf = Buffer.alloc(length);
      fs.readSync(this.postingsFd, postingBuf, 0, length, offset);
      const docs = decodePostingList(postingBuf);
      for (const d of docs) allDocs.push(d);
    }
    return allDocs;
  }
}
