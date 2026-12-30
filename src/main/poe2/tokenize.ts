/**
 * CJK unigram+bigram + ASCII tokenizer for SQLite FTS5 indexing and search.
 * Compatible with existing poe2_knowledge.sqlite and trade2_dict.sqlite tables.
 */

const CJK_RE = /[\u4e00-\u9fff]+/g;
const ALNUM_RE = /[a-zA-Z0-9_]+/g;

export function normalizeText(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, " ");
}

export function tokenizeForFts(text: string): string {
  const tokens: string[] = [];
  const lowered = text.toLowerCase();

  for (const m of lowered.matchAll(ALNUM_RE)) {
    tokens.push(m[0]);
  }
  for (const m of lowered.matchAll(CJK_RE)) {
    const run = m[0];
    if (run.length === 1) {
      tokens.push(run);
    } else {
      for (let i = 0; i < run.length - 1; i++) {
        tokens.push(run.slice(i, i + 2));
      }
      for (const ch of run) {
        tokens.push(ch);
      }
    }
  }
  return tokens.join(" ");
}

export function buildFtsQuery(query: string): string {
  const seen = new Set<string>();
  const toks: string[] = [];
  for (const t of tokenizeForFts(query).split(/\s+/)) {
    if (t && !seen.has(t)) {
      seen.add(t);
      toks.push(t);
    }
  }
  if (toks.length === 0) return "";
  const rich = toks.filter((t) => t.length >= 2);
  const chosen = rich.length > 0 ? rich : toks;
  return chosen
    .slice(0, 10)
    .map((t) => `"${t.replace(/"/g, "")}"`)
    .join(" AND ");
}
