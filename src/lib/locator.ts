import { ExtractedPaper, PaperParagraph, ReadingContext } from '../types/paper';

const CHINESE_NUM_MAP: Record<string, string> = {
  一: '1',
  二: '2',
  两: '2',
  三: '3',
  四: '4',
  五: '5',
  六: '6',
  七: '7',
  八: '8',
  九: '9',
  十: '10',
};

function extractMentionedFigureNumbers(question: string): string[] {
  const nums = new Set<string>();
  const q = question;

  // Match English: Fig. 1, Fig 2a, Figure 3
  const enRe = /\b(?:extended\s+data\s+|supplementary\s+)?fig(?:ure)?s?\.?\s*(\d+)/gi;
  let m: RegExpExecArray | null;
  while ((m = enRe.exec(q)) !== null) {
    nums.add(m[1]);
  }

  // Match Chinese: 图1, 图 2, 图一, 第一张图
  const cnDigitRe = /(?:图|第)\s*(\d+)\s*(?:张?图)?/g;
  while ((m = cnDigitRe.exec(q)) !== null) {
    nums.add(m[1]);
  }

  const cnWordRe = /(?:图|第)\s*([一二两三四五六七八九十])\s*(?:张?图)?/g;
  while ((m = cnWordRe.exec(q)) !== null) {
    const mapped = CHINESE_NUM_MAP[m[1]];
    if (mapped) nums.add(mapped);
  }

  return Array.from(nums);
}

function extractMentionedParagraphIndices(question: string): number[] {
  const indices = new Set<number>();
  const pRe = /(?:\bP|pm-p-|第\s*)(\d+)\s*(?:段)?/gi;
  let m: RegExpExecArray | null;
  while ((m = pRe.exec(question)) !== null) {
    const n = Number(m[1]);
    if (n > 0 && n < 1000) indices.add(n);
  }
  return Array.from(indices);
}

function extractSearchTerms(question: string): string[] {
  const terms = new Set<string>();
  // English / alphanumeric biological identifiers (e.g. PARP1, HPF1, EB47, Cryo-EM, SDS-PAGE)
  const enMatches = question.match(/[A-Za-z][A-Za-z0-9-]{2,}/g) || [];
  const stopWords = new Set(['the', 'and', 'for', 'with', 'this', 'that', 'what', 'how', 'why', 'figure', 'fig']);
  for (const raw of enMatches) {
    const lower = raw.toLowerCase();
    if (!stopWords.has(lower)) {
      terms.add(lower);
    }
  }
  return Array.from(terms);
}

export function retrieveRelevantParagraphsForQuestion(
  paper: ExtractedPaper,
  question: string,
  readingCtx?: ReadingContext | null,
  topK = 8
): PaperParagraph[] {
  if (paper.paragraphs.length === 0) return [];

  const qLower = question.toLowerCase();
  const figNums = extractMentionedFigureNumbers(question);
  const paraIndices = extractMentionedParagraphIndices(question);
  const searchTerms = extractSearchTerms(question);

  const asksMethods = /方法|怎么纯化|怎么测|浓度|温度|缓冲液|buffer|protocol|method|电镜|cryo|统计|t-test|检验|p值|试剂|抗体|质粒|表达/i.test(
    question
  );
  const asksLimitation = /局限|不足|缺点|限制|未来|展望|讨论|limitation|discussion|future/i.test(question);
  const asksIntro = /背景|痛点|空白|为什么做|科学问题|假说|gap|introduction|background/i.test(question);

  const visibleIdxSet = new Set<number>();
  if (readingCtx) {
    for (const pid of [readingCtx.selectedParagraphId, ...readingCtx.visibleParagraphIds]) {
      if (!pid) continue;
      const found = paper.paragraphs.find((p) => p.id === pid);
      if (found) visibleIdxSet.add(found.index);
    }
  }

  const scored = paper.paragraphs.map((p) => {
    let score = 0;
    const textLower = (p.text + ' ' + (p.subHeading || '')).toLowerCase();

    if (paraIndices.includes(p.index)) {
      score += 40;
    }

    // Figure cross-reference matching
    for (const num of figNums) {
      const matchesRef = p.referencedFigures.some((lbl) => new RegExp(`\\b${num}\\b`).test(lbl));
      if (matchesRef) score += 25;
      if (new RegExp(`fig(?:ure)?\\.?\\s*${num}\\b`, 'i').test(p.text)) score += 15;
    }

    // Section intent boost
    if (asksMethods && p.sectionCategory === 'methods') score += 14;
    if (asksLimitation && p.sectionCategory === 'discussion') score += 14;
    if (asksIntro && p.sectionCategory === 'intro') score += 12;

    // English keyword / gene / protein matching
    for (const term of searchTerms) {
      if (textLower.includes(term)) {
        score += term.length >= 5 ? 10 : 7;
      }
    }

    // Selected text / visible reading viewport boost
    if (readingCtx?.selectedParagraphId === p.id) score += 24;
    if (readingCtx?.visibleParagraphIds.includes(p.id)) score += 12;
    for (const vIdx of visibleIdxSet) {
      if (Math.abs(p.index - vIdx) === 1) score += 4;
    }

    // Slight boost for Results/Discussion over raw methods when not specifically asking methods
    if (!asksMethods && (p.sectionCategory === 'results' || p.sectionCategory === 'discussion')) {
      score += 1;
    }

    // Also match common Chinese concept -> English scientific anchors
    if (/单分子|共定位/.test(qLower) && /single-molecule|colocaliz|co-localiz|smfret|tirf/i.test(textLower)) {
      score += 16;
    }
    if (/电镜|冷冻电镜|结构/.test(qLower) && /cryo-em|ns-em|structure|resolution|map|pdb/i.test(textLower)) {
      score += 14;
    }
    if (/对照|抑制剂/.test(qLower) && /control|dmso|inhibitor|parpi|mutant|wild-type|\bwt\b/i.test(textLower)) {
      score += 12;
    }

    return { para: p, score };
  });

  scored.sort((a, b) => b.score - a.score || a.para.index - b.para.index);
  const picked = scored.slice(0, topK).map((s) => s.para);
  // Restore natural document order for cleaner reading by LLM
  picked.sort((a, b) => a.index - b.index);
  return picked;
}

export interface LocateParseResult {
  headerReady: boolean;
  hasLocateTag: boolean;
  displayMarkdown: string;
  paragraphIds: string[];
  figureIds: string[];
  openFigureId?: string;
}

function normalizeParagraphToken(token: string, paper: ExtractedPaper): string | null {
  const clean = token.trim().replace(/^["'`]|["'`]$/g, '');
  if (!clean || /^none$/i.test(clean)) return null;

  const exact = paper.paragraphs.find((p) => p.id === clean);
  if (exact) return exact.id;

  const numMatch = clean.match(/^(?:pm-p-|P)?(\d+)$/i);
  if (numMatch) {
    const idx = Number(numMatch[1]);
    const byIdx = paper.paragraphs.find((p) => p.index === idx);
    if (byIdx) return byIdx.id;
  }
  return null;
}

function normalizeFigureToken(token: string, paper: ExtractedPaper): string | null {
  const clean = token.trim().replace(/^["'`]|["'`]$/g, '');
  if (!clean || /^none$/i.test(clean)) return null;

  const exact = paper.figures.find((f) => f.id.toLowerCase() === clean.toLowerCase());
  if (exact) return exact.id;

  const byLabel = paper.figures.find((f) => f.label.toLowerCase() === clean.toLowerCase());
  if (byLabel) return byLabel.id;

  const numMatch = clean.match(/^(?:Extended\s+Data\s+|ED|Supplementary\s+|Supp\.?\s*|S|Fig(?:ure)?\.?\s*)?([A-Za-z]*\d+[A-Za-z]?)$/i);
  if (numMatch) {
    const rawNum = numMatch[1].toUpperCase();
    const byNum = paper.figures.find(
      (f) => f.number.toUpperCase() === rawNum || `FIG${f.number.toUpperCase()}` === clean.toUpperCase()
    );
    if (byNum) return byNum.id;
  }

  // Extract digits as last resort
  const digitOnly = clean.match(/(\d+)/);
  if (digitOnly) {
    const prefix = /ED|Extended/i.test(clean) ? `ED${digitOnly[1]}` : /S|Supp/i.test(clean) ? `S${digitOnly[1]}` : digitOnly[1];
    const matched = paper.figures.find((f) => f.number.toUpperCase() === prefix.toUpperCase());
    if (matched) return matched.id;
  }

  return null;
}

export function parseLocateHeader(rawStreamText: string, paper: ExtractedPaper): LocateParseResult {
  const trimmed = rawStreamText.trimStart();
  const leadingWsLen = rawStreamText.length - trimmed.length;

  // Streaming flicker prevention while header line is still arriving
  if (trimmed.length === 1 && trimmed === '[') {
    return {
      headerReady: false,
      hasLocateTag: false,
      displayMarkdown: '',
      paragraphIds: [],
      figureIds: [],
    };
  }
  if (trimmed.startsWith('[[') && !trimmed.includes(']]') && !trimmed.includes('\n') && trimmed.length < 240) {
    return {
      headerReady: false,
      hasLocateTag: false,
      displayMarkdown: '',
      paragraphIds: [],
      figureIds: [],
    };
  }

  const headerMatch = trimmed.match(/^\[\[LOCATE\s*:([^\]]*)\]\]\s*/i);
  if (!headerMatch) {
    return {
      headerReady: true,
      hasLocateTag: false,
      displayMarkdown: rawStreamText,
      paragraphIds: [],
      figureIds: [],
    };
  }

  const body = headerMatch[1].trim();
  const displayMarkdown = rawStreamText.slice(leadingWsLen + headerMatch[0].length).trimStart();

  const pIds = new Set<string>();
  const fIds = new Set<string>();
  let openFigureId: string | undefined;

  if (body.includes('=')) {
    const segments = body.split('|');
    for (const seg of segments) {
      const eqIdx = seg.indexOf('=');
      if (eqIdx === -1) continue;
      const key = seg.slice(0, eqIdx).trim().toLowerCase();
      const val = seg.slice(eqIdx + 1).trim();
      if (!val || /^none$/i.test(val)) continue;

      const tokens = val.split(/[,，\s]+/).filter(Boolean);
      if (key.startsWith('para')) {
        for (const t of tokens) {
          const id = normalizeParagraphToken(t, paper);
          if (id) pIds.add(id);
        }
      } else if (key.startsWith('fig')) {
        for (const t of tokens) {
          const id = normalizeFigureToken(t, paper);
          if (id) fIds.add(id);
        }
      } else if (key.startsWith('open')) {
        const id = normalizeFigureToken(val, paper);
        if (id) {
          openFigureId = id;
          fIds.add(id);
        }
      }
    }
  } else {
    // Fallback comma-separated tokens: [[LOCATE: pm-p-11, Fig1]]
    const tokens = body.split(/[,，|]+/).filter(Boolean);
    for (const t of tokens) {
      if (/fig/i.test(t)) {
        const fid = normalizeFigureToken(t, paper);
        if (fid) fIds.add(fid);
      } else {
        const pid = normalizeParagraphToken(t, paper);
        if (pid) pIds.add(pid);
      }
    }
  }

  return {
    headerReady: true,
    hasLocateTag: true,
    displayMarkdown,
    paragraphIds: Array.from(pIds),
    figureIds: Array.from(fIds),
    openFigureId,
  };
}
