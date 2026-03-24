export function extractTrigrams(text: string): Set<string> {
  const trigrams = new Set<string>();
  for (let i = 0; i <= text.length - 3; i++) {
    trigrams.add(text.substring(i, i + 3));
  }
  return trigrams;
}

export function decomposeRegex(pattern: string): {
  required: string[][];
  optional: string[][];
} {
  // Split on top-level alternation '|'
  const alternatives = splitTopLevelAlternatives(pattern);

  if (alternatives.length > 1) {
    // Each alternative is an OR branch — extract trigrams from each
    const optional = alternatives
      .map((alt) => extractTrigramsFromLiteral(alt))
      .filter((t) => t.length > 0);
    return { required: [], optional };
  }

  // Single branch: extract required trigrams
  const required = extractTrigramsFromLiteral(pattern);
  return {
    required: required.length > 0 ? [required] : [],
    optional: [],
  };
}

function splitTopLevelAlternatives(pattern: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  let escaped = false;
  let inCharClass = false;

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];

    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }

    if (ch === "\\") {
      escaped = true;
      current += ch;
      continue;
    }

    if (ch === "[") {
      inCharClass = true;
      current += ch;
      continue;
    }

    if (ch === "]" && inCharClass) {
      inCharClass = false;
      current += ch;
      continue;
    }

    if (inCharClass) {
      current += ch;
      continue;
    }

    if (ch === "(") {
      depth++;
      current += ch;
      continue;
    }

    if (ch === ")") {
      depth--;
      current += ch;
      continue;
    }

    if (ch === "|" && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }

    current += ch;
  }

  parts.push(current);
  return parts;
}

function extractTrigramsFromLiteral(pattern: string): string[] {
  // Extract literal segments by splitting on regex metacharacters/wildcards
  // Wildcards that break literal runs: .  *  +  ?  [...]  {..}  (...)  ^  $
  const literalSegments = extractLiteralSegments(pattern);

  const trigrams: string[] = [];
  for (const seg of literalSegments) {
    if (seg.length >= 3) {
      for (let i = 0; i <= seg.length - 3; i++) {
        trigrams.push(seg.substring(i, i + 3));
      }
    }
  }

  return trigrams;
}

function extractLiteralSegments(pattern: string): string[] {
  const segments: string[] = [];
  let current = "";
  let i = 0;

  while (i < pattern.length) {
    const ch = pattern[i];

    // Escape sequence: next char is literal
    if (ch === "\\") {
      if (i + 1 < pattern.length) {
        const next = pattern[i + 1];
        // Only treat as literal if it's escaping a metacharacter
        if (/[.*+?^${}()|[\]\\\/]/.test(next)) {
          current += next;
          i += 2;
          continue;
        }
        // Shorthand classes like \d, \w, \s break the literal run
        segments.push(current);
        current = "";
        i += 2;
        continue;
      }
      i++;
      continue;
    }

    // Character class [...]
    if (ch === "[") {
      segments.push(current);
      current = "";
      // Skip until closing ]
      i++;
      while (i < pattern.length && pattern[i] !== "]") {
        if (pattern[i] === "\\" && i + 1 < pattern.length) i++;
        i++;
      }
      i++; // skip ]
      continue;
    }

    // Grouping parens — break literal run but continue
    if (ch === "(" || ch === ")") {
      segments.push(current);
      current = "";
      i++;
      continue;
    }

    // Quantifiers and wildcards break the literal run
    if (ch === "." || ch === "*" || ch === "+" || ch === "?" || ch === "^" || ch === "$" || ch === "{" || ch === "}") {
      segments.push(current);
      current = "";
      i++;
      continue;
    }

    // Alternation at this level shouldn't happen (handled above), but just in case
    if (ch === "|") {
      segments.push(current);
      current = "";
      i++;
      continue;
    }

    current += ch;
    i++;
  }

  segments.push(current);
  return segments.filter((s) => s.length > 0);
}
