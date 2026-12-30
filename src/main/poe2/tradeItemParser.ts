/**
 * Pure-local parser for PoE2 in-game Ctrl+C item text (CN / EN, handles spaced CN labels).
 */

const SEP = "--------";
const ILVL_RE = /^(?:物\s*品\s*等\s*级|Item Level)[:：]\s*(\d+)/i;
const QUALITY_RE = /^(?:品\s*质|Quality)[:：]\s*\+?(\d+)%/i;
const RARITY_RE = /^(?:稀\s*有\s*度|Rarity)[:：]\s*(.+)/i;
const CLASS_RE = /^(?:物\s*品\s*类\s*别|Item Class)[:：]\s*(.+)/i;
const REQ_LEVEL_RE = /(?:等\s*级|Level)[:：]\s*(\d+)/i;
const TAG_SUFFIX_RE = /\s*\((implicit|enchant|rune|fractured|crafted|desecrated)\)\s*$/i;

const RARITY_MAP: Record<string, string> = {
  普通: "normal",
  normal: "normal",
  魔法: "magic",
  magic: "magic",
  稀有: "rare",
  rare: "rare",
  传奇: "unique",
  unique: "unique",
  通货: "currency",
  currency: "currency",
  宝石: "gem",
  gem: "gem",
};

export interface ParsedItemText {
  error?: string;
  item_class: string | null;
  rarity: string | null;
  name: string | null;
  type_line: string | null;
  ilvl: number | null;
  quality: number | null;
  req_level: number | null;
  corrupted: boolean;
  unidentified: boolean;
  mods: Record<string, string[]>;
}

export function parseItemText(text: string): ParsedItemText {
  const sections = text
    .replace(/\r\n/g, "\n")
    .split(SEP)
    .map((chunk) =>
      chunk
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean),
    )
    .filter((s) => s.length > 0);

  if (sections.length === 0) {
    return {
      error: "空文本，无法解析。",
      item_class: null,
      rarity: null,
      name: null,
      type_line: null,
      ilvl: null,
      quality: null,
      req_level: null,
      corrupted: false,
      unidentified: false,
      mods: {},
    };
  }

  const mods: Record<string, string[]> = {
    enchant: [],
    implicit: [],
    rune: [],
    fractured: [],
    explicit: [],
    crafted: [],
    desecrated: [],
  };

  const result: ParsedItemText = {
    item_class: null,
    rarity: null,
    name: null,
    type_line: null,
    ilvl: null,
    quality: null,
    req_level: null,
    corrupted: false,
    unidentified: false,
    mods: {},
  };

  const remainingHeader: string[] = [];
  for (const line of sections[0]) {
    const cm = line.match(CLASS_RE);
    const rm = line.match(RARITY_RE);
    if (cm) {
      result.item_class = cm[1].trim();
    } else if (rm) {
      const rawR = rm[1].trim();
      result.rarity = RARITY_MAP[rawR.toLowerCase()] ?? rawR;
    } else {
      remainingHeader.push(line);
    }
  }
  if (remainingHeader.length >= 2) {
    result.name = remainingHeader[0];
    result.type_line = remainingHeader[1];
  } else if (remainingHeader.length === 1) {
    result.type_line = remainingHeader[0];
  }

  for (const sec of sections.slice(1)) {
    const joined = sec.join("\n");
    const hasReqHeader = sec.some((l) => /^(?:需\s*求|Requirements)/i.test(l));
    if (hasReqHeader) {
      const m = joined.match(REQ_LEVEL_RE);
      if (m) result.req_level = Number.parseInt(m[1], 10);
    }

    const remainingLines: string[] = [];
    for (const line of sec) {
      if (/^(?:已\s*腐\s*化|Corrupted)$/i.test(line)) {
        result.corrupted = true;
        continue;
      }
      if (/^(?:未\s*鉴\s*定|Unidentified)$/i.test(line)) {
        result.unidentified = true;
        continue;
      }
      const im = line.match(ILVL_RE);
      if (im) {
        result.ilvl = Number.parseInt(im[1], 10);
        continue;
      }
      const qm = line.match(QUALITY_RE);
      if (qm) {
        result.quality = Number.parseInt(qm[1], 10);
        continue;
      }
      remainingLines.push(line);
    }

    if (hasReqHeader || remainingLines.length === 0) continue;
    if (remainingLines.every((l) => l.includes(":") || l.includes("："))) continue;

    for (const line of remainingLines) {
      const tm = line.match(TAG_SUFFIX_RE);
      if (tm) {
        const tag = tm[1].toLowerCase();
        const clean = line.slice(0, tm.index).trim();
        (mods[tag] ??= []).push(clean);
      } else if (line.includes("(基底)") || line.includes("（基底）")) {
        mods.implicit.push(line.replace(/[（(]基底[)）]/g, "").trim());
      } else if (line.includes("(附魔)") || line.includes("（附魔）")) {
        mods.enchant.push(line.replace(/[（(]附魔[)）]/g, "").trim());
      } else if (line.includes("(符文)") || line.includes("（符文）")) {
        mods.rune.push(line.replace(/[（(]符文[)）]/g, "").trim());
      } else {
        mods.explicit.push(line);
      }
    }
  }

  for (const [k, v] of Object.entries(mods)) {
    if (v.length > 0) result.mods[k] = v;
  }
  return result;
}
