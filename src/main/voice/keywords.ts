import { readFileSync, writeFileSync } from 'node:fs';
import { pinyin } from 'pinyin-pro';

const CJK_SYLLABLE_SPLIT_RE = /^(zh|ch|sh|[bpmfdtnlgkhjqxrzcsyw])(.+)$/;
const CJK_CHAR_RE = /[\u4e00-\u9fff]/;

export interface CompiledKeywordsResult {
  content: string;
  entries: string[];
  skipped: Array<{ phrase: string; reason: string }>;
}

function splitChineseSyllable(syllable: string): string[] {
  const s = syllable.trim().toLowerCase();
  if (!s) return [];
  const m = s.match(CJK_SYLLABLE_SPLIT_RE);
  if (!m) return [s];
  return [m[1], m[2]];
}

function loadTokenSet(tokensPath: string): Set<string> {
  const set = new Set<string>();
  const lines = readFileSync(tokensPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const tok = trimmed.split(/\s+/)[0];
    if (tok) set.add(tok);
  }
  return set;
}

function loadEnglishLexicon(enPhonePath: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const lines = readFileSync(enPhonePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/\s+/);
    if (parts.length < 2) continue;
    const word = parts[0].toUpperCase();
    if (!map.has(word)) {
      map.set(word, parts.slice(1));
    }
  }
  return map;
}

export function splitWakeWordInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\r\n,，;；/、]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

/**
 * Compiles user-supplied Chinese / English / mixed wake phrases into
 * sherpa-onnx `phone+ppinyin` format required by `kws-zipformer-zh-en-3M`.
 */
export function compileKeywordsFile(opts: {
  rawWakeWords: string;
  tokensPath: string;
  enPhonePath: string;
  outPath: string;
}): CompiledKeywordsResult {
  const validTokens = loadTokenSet(opts.tokensPath);
  const enLex = loadEnglishLexicon(opts.enPhonePath);
  const phrases = splitWakeWordInput(opts.rawWakeWords);

  const lines: string[] = [];
  const entries: string[] = [];
  const skipped: Array<{ phrase: string; reason: string }> = [];

  for (const phrase of phrases) {
    const chunks = phrase.match(/[\u4e00-\u9fff]+|[A-Za-z0-9']+/g) ?? [];
    if (chunks.length === 0) {
      skipped.push({ phrase, reason: '未包含有效中英文字符' });
      continue;
    }

    const tokens: string[] = [];
    let errorReason: string | null = null;

    for (const chunk of chunks) {
      if (CJK_CHAR_RE.test(chunk)) {
        const syllables = pinyin(chunk, {
          type: 'array',
          toneType: 'symbol',
          v: false,
          toneSandhi: false,
        });
        for (const syl of syllables) {
          const parts = splitChineseSyllable(syl);
          for (const p of parts) {
            if (!validTokens.has(p)) {
              errorReason = `不支持的拼音音素 "${p}"`;
              break;
            }
            tokens.push(p);
          }
          if (errorReason) break;
        }
      } else {
        const wordUpper = chunk.toUpperCase();
        const phones = enLex.get(wordUpper);
        if (!phones) {
          errorReason = `英文词典中未收录 "${chunk}"`;
          break;
        }
        for (const ph of phones) {
          if (!validTokens.has(ph)) {
            errorReason = `不支持的英文音素 "${ph}"`;
            break;
          }
          tokens.push(ph);
        }
      }
      if (errorReason) break;
    }

    if (errorReason || tokens.length === 0) {
      skipped.push({ phrase, reason: errorReason ?? '无有效音素' });
      continue;
    }

    const label = phrase.replace(/\s+/g, '_');
    lines.push(`${tokens.join(' ')} @${label}`);
    entries.push(phrase);
  }

  const content = lines.join('\n') + (lines.length > 0 ? '\n' : '');
  writeFileSync(opts.outPath, content, 'utf8');
  return { content, entries, skipped };
}
