import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as XLSX from 'xlsx';
import {
  ExtractedPaper,
  PaperAttachment,
  ParsedAttachmentRecord,
  SpreadsheetSheetPreview,
} from '../types/paper';

const MAX_ATTACHMENT_BYTES = 45 * 1024 * 1024; // 45 MB guard
const MAX_PDF_CHARS = 80000;
const MAX_XLSX_CHARS = 60000;

export function configurePdfWorkerSrc(workerUrl: string) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
}

if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
  configurePdfWorkerSrc(chrome.runtime.getURL('pdf.worker.mjs'));
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function fetchAttachmentBytes(
  url: string,
  tabId?: number | null,
  signal?: AbortSignal
): Promise<ArrayBuffer> {
  const tryFetch = async (credentials: RequestCredentials) => {
    const resp = await fetch(url, { credentials, signal });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const lenHeader = Number(resp.headers.get('content-length') || 0);
    if (lenHeader > MAX_ATTACHMENT_BYTES) {
      throw new Error(`附件体积过大 (${Math.round(lenHeader / 1024 / 1024)} MB > 45 MB)，请点击「↗ 打开原文件」直接查看。`);
    }
    const buf = await resp.arrayBuffer();
    if (buf.byteLength > MAX_ATTACHMENT_BYTES) {
      throw new Error(`附件体积过大 (${Math.round(buf.byteLength / 1024 / 1024)} MB > 45 MB)，请点击「↗ 打开原文件」直接查看。`);
    }
    return buf;
  };

  try {
    return await tryFetch('include');
  } catch (err1) {
    if ((err1 as Error).name === 'AbortError') throw err1;
    try {
      return await tryFetch('omit');
    } catch (err2) {
      if ((err2 as Error).name === 'AbortError') throw err2;
      if (tabId && typeof chrome !== 'undefined' && chrome.tabs?.sendMessage) {
        const res = (await chrome.tabs.sendMessage(tabId, {
          type: 'FETCH_ATTACHMENT_BASE64',
          url,
        })) as { ok?: boolean; base64?: string; error?: string } | undefined;
        if (res?.ok && res.base64) {
          const buf = base64ToArrayBuffer(res.base64);
          if (buf.byteLength > MAX_ATTACHMENT_BYTES) {
            throw new Error('附件体积超过 45 MB，请直接打开原文件查看。');
          }
          return buf;
        }
        if (res?.error) {
          throw new Error(`附件下载失败：${res.error}`);
        }
      }
      throw new Error(
        `无法自动拉取附件（${(err2 as Error).message || String(err2)}），可能是机构权限墙或防盗链限制，请点击「↗ 打开原文件」查看。`
      );
    }
  }
}

export async function parsePdfBuffer(
  buffer: ArrayBuffer,
  maxPages = 60
): Promise<{ pageCount: number; extractedText: string; truncated: boolean }> {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    useSystemFonts: true,
    verbosity: 0,
  });

  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;
  const limitPages = Math.min(totalPages, maxPages);
  const pageTexts: string[] = [];
  let charTotal = 0;
  let truncated = totalPages > maxPages;

  for (let p = 1; p <= limitPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const lines: string[] = [];
    let currentLine = '';

    for (const rawItem of content.items) {
      const item = rawItem as { str?: string; hasEOL?: boolean };
      if (typeof item.str !== 'string') continue;
      currentLine += item.str;
      if (item.hasEOL) {
        const cleaned = currentLine.replace(/\s+/g, ' ').trim();
        if (cleaned) lines.push(cleaned);
        currentLine = '';
      } else {
        currentLine += ' ';
      }
    }
    const tail = currentLine.replace(/\s+/g, ' ').trim();
    if (tail) lines.push(tail);

    const pageStr = `=== [Page ${p}/${totalPages}] ===\n${lines.join('\n')}`;
    if (charTotal + pageStr.length > MAX_PDF_CHARS) {
      const remaining = MAX_PDF_CHARS - charTotal;
      if (remaining > 120) {
        pageTexts.push(pageStr.slice(0, remaining) + '\n...（内容过长已截断）');
      }
      truncated = true;
      break;
    }

    pageTexts.push(pageStr);
    charTotal += pageStr.length;
  }

  await pdf.destroy();

  return {
    pageCount: totalPages,
    extractedText: pageTexts.join('\n\n'),
    truncated,
  };
}

export function parseSpreadsheetBuffer(
  buffer: ArrayBuffer,
  _fileName = ''
): { sheets: SpreadsheetSheetPreview[]; extractedText: string; truncated: boolean } {
  const workbook = XLSX.read(new Uint8Array(buffer), { type: 'array' });
  const sheets: SpreadsheetSheetPreview[] = [];
  const summarySections: string[] = [];
  let charTotal = 0;
  let truncated = false;

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;

    const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      blankrows: false,
    });

    const nonEmptyRows = rawRows.filter(
      (row) => Array.isArray(row) && row.some((cell) => String(cell ?? '').trim() !== '')
    );

    const totalRows = nonEmptyRows.length;
    const totalCols = nonEmptyRows.reduce((max, r) => Math.max(max, r.length), 0);

    const formatCell = (val: unknown): string => {
      if (val === null || val === undefined) return '';
      const s = String(val).replace(/\s+/g, ' ').trim();
      return s.length > 60 ? s.slice(0, 57) + '...' : s;
    };

    const previewRows: string[][] = nonEmptyRows
      .slice(0, 25)
      .map((row) => row.slice(0, 12).map(formatCell));

    sheets.push({
      name: sheetName,
      totalRows,
      totalCols,
      previewRows,
    });

    const tsvRows = nonEmptyRows
      .slice(0, 35)
      .map((row) => row.slice(0, 16).map(formatCell).join('\t'));

    const section = [
      `=== [Sheet: ${sheetName} | 共 ${totalRows} 行 × ${totalCols} 列] ===`,
      ...tsvRows,
      totalRows > 35 ? `...（其余 ${totalRows - 35} 行数据已省略）` : '',
    ]
      .filter(Boolean)
      .join('\n');

    if (charTotal + section.length > MAX_XLSX_CHARS) {
      const remaining = MAX_XLSX_CHARS - charTotal;
      if (remaining > 200) {
        summarySections.push(section.slice(0, remaining) + '\n...（工作表摘要已截断）');
      }
      truncated = true;
      break;
    }

    summarySections.push(section);
    charTotal += section.length;
  }

  return {
    sheets,
    extractedText: summarySections.join('\n\n'),
    truncated,
  };
}

export async function downloadAndParseAttachment(
  att: PaperAttachment,
  tabId?: number | null,
  signal?: AbortSignal
): Promise<ParsedAttachmentRecord> {
  const buffer = await fetchAttachmentBytes(att.url, tabId, signal);

  if (att.fileType === 'pdf') {
    const res = await parsePdfBuffer(buffer);
    return {
      attachmentId: att.id,
      title: att.title,
      category: att.category,
      fileType: att.fileType,
      parsedAt: Date.now(),
      pageCount: res.pageCount,
      extractedText: res.extractedText,
      truncated: res.truncated,
    };
  }

  if (att.fileType === 'xlsx' || att.fileType === 'csv') {
    const res = parseSpreadsheetBuffer(buffer, att.title);
    return {
      attachmentId: att.id,
      title: att.title,
      category: att.category,
      fileType: att.fileType,
      parsedAt: Date.now(),
      sheets: res.sheets,
      extractedText: res.extractedText,
      truncated: res.truncated,
    };
  }

  throw new Error(`暂不支持在线解析 .${att.fileType} 格式文件，请点击「↗ 打开原文件」查看。`);
}

export interface ExtractedSuppFigure {
  id: string;
  label: string;
  caption: string;
  imageUrl?: string;
  dataUrl?: string;
  sourceTitle: string;
  mentionCount: number;
  linkedMainFigureLabel?: string;
}

export function isSupplementaryFigureLabel(label: string, caption = ''): boolean {
  const combined = `${label} ${caption}`.trim();
  return /\b(?:extended\s+data|supplementary|appendix|supp\.?)\s+fig/i.test(combined) ||
    /\bfig(?:ure)?\.?\s*s\d+\b/i.test(label);
}

function normalizeSuppKey(rawLabel: string): string {
  const extMatch = rawLabel.match(/extended\s+data\s+fig(?:ure)?\.?\s*(\d+)/i);
  if (extMatch) return `ext:${extMatch[1]}`;
  const suppMatch = rawLabel.match(/(?:supplementary\s+fig(?:ure)?\.?|fig(?:ure)?\.?\s*s)\s*(\d+)/i);
  if (suppMatch) return `supp:${suppMatch[1]}`;
  const fallbackNum = rawLabel.match(/(\d+)/);
  return fallbackNum ? `num:${fallbackNum[1]}` : rawLabel.toLowerCase();
}

function scanSuppMentionCounts(paper: ExtractedPaper): {
  counts: Map<string, number>;
  linkedMainMap: Map<string, string>;
} {
  const counts = new Map<string, number>();
  const linkedMainMap = new Map<string, string>();
  const bump = (key: string, paraText: string) => {
    counts.set(key, (counts.get(key) || 0) + 1);
    if (!linkedMainMap.has(key)) {
      // Infer linked main figure from co-mention in same paragraph (e.g. "Fig. 2 ... Supplementary Fig. 3")
      const mainMatch = paraText.match(/\bFig(?:ure)?\.?\s*(\d+)(?:[a-z])?\b/i);
      if (mainMatch?.[1]) {
        linkedMainMap.set(key, `Fig. ${mainMatch[1]}`);
      }
    }
  };

  for (const p of paper.paragraphs || []) {
    const t = p.text || '';
    for (const m of t.matchAll(/\bextended\s+data\s+fig(?:ure)?\.?\s*(\d+)/gi)) {
      bump(`ext:${m[1]}`, t);
    }
    for (const m of t.matchAll(/\bsupplementary\s+fig(?:ure)?\.?\s*(\d+)/gi)) {
      bump(`supp:${m[1]}`, t);
    }
    for (const m of t.matchAll(/\bfig(?:ure)?\.?\s*s(\d+)\b/gi)) {
      bump(`supp:${m[1]}`, t);
    }
  }

  return { counts, linkedMainMap };
}

export async function extractKeySupplementaryFigures(
  paper: ExtractedPaper,
  tabId?: number | null,
  signal?: AbortSignal,
  maxFigures = 16,
): Promise<ExtractedSuppFigure[]> {
  const { counts: mentionCounts, linkedMainMap } = scanSuppMentionCounts(paper);
  const collected: ExtractedSuppFigure[] = [];
  const seenKeys = new Set<string>();

  // 1) Collect Extended Data / Supplementary Figures already scraped in HTML DOM
  for (const fig of paper.figures || []) {
    if (!isSupplementaryFigureLabel(fig.label, fig.caption)) continue;
    const normKey = normalizeSuppKey(fig.label || fig.caption);
    if (seenKeys.has(normKey)) continue;
    seenKeys.add(normKey);
    collected.push({
      id: fig.id,
      label: fig.label || 'Extended Data Fig.',
      caption: fig.caption || fig.label,
      imageUrl: fig.highResUrl || fig.thumbUrl,
      sourceTitle: '网页 Extended Data / 补充附图',
      mentionCount: mentionCounts.get(normKey) || 0,
      linkedMainFigureLabel: linkedMainMap.get(normKey),
    });
  }

  // 2) Inspect Supplementary PDFs (render high-value pages with scale: 1.5 when Canvas is available)
  const suppPdfs = (paper.attachments || [])
    .filter(
      (att) =>
        att.category === 'supplementary' &&
        (att.fileType === 'pdf' || /\.pdf(?:$|\?)/i.test(att.url)),
    )
    .slice(0, 2);

  for (const att of suppPdfs) {
    if (signal?.aborted) break;
    if (collected.length >= maxFigures + 3) break;

    let pdf: pdfjsLib.PDFDocumentProxy | null = null;
    try {
      const buf = await fetchAttachmentBytes(att.url, tabId, signal);
      const loadingTask = pdfjsLib.getDocument({
        data: new Uint8Array(buf),
        isEvalSupported: false,
        useSystemFonts: true,
      });
      pdf = await loadingTask.promise;

      const inspectPages = Math.min(pdf.numPages, 24);
      for (let pageNum = 1; pageNum <= inspectPages; pageNum++) {
        if (signal?.aborted) break;
        const page = await pdf.getPage(pageNum);
        const textContent = await page.getTextContent();
        const pageText = textContent.items
          .map((it) => ('str' in it ? it.str : ''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();

        const figMatch = pageText.match(
          /\b(?:Supplementary\s+Fig(?:ure)?\.?\s*(\d+)|Fig(?:ure)?\.?\s*S(\d+)|Extended\s+Data\s+Fig(?:ure)?\.?\s*(\d+))/i,
        );
        if (!figMatch) continue;

        const num = figMatch[1] || figMatch[2] || figMatch[3];
        const isExt = /extended/i.test(figMatch[0]);
        const normKey = `${isExt ? 'ext' : 'supp'}:${num}`;
        if (seenKeys.has(normKey)) continue;

        const label = isExt ? `Extended Data Fig. ${num}` : `Supplementary Fig. ${num}`;
        const matchIdx = figMatch.index ?? 0;
        const captionSnippet = pageText
          .slice(matchIdx, Math.min(pageText.length, matchIdx + 440))
          .trim();

        let dataUrl: string | undefined;
        if (typeof document !== 'undefined') {
          try {
            const viewport = page.getViewport({ scale: 1.5 });
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.floor(viewport.width));
            canvas.height = Math.max(1, Math.floor(viewport.height));
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.fillStyle = '#FFFFFF';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              await page.render({ canvasContext: ctx, viewport }).promise;
              dataUrl = canvas.toDataURL('image/jpeg', 0.84);
            }
          } catch {
            dataUrl = undefined;
          }
        }

        seenKeys.add(normKey);
        collected.push({
          id: `supp-pdf-${normKey.replace(':', '-')}-p${pageNum}`,
          label,
          caption: captionSnippet,
          dataUrl,
          sourceTitle: `${att.title} (P.${pageNum})`,
          mentionCount: mentionCounts.get(normKey) || 0,
          linkedMainFigureLabel: linkedMainMap.get(normKey),
        });

        if (collected.length >= maxFigures + 3) break;
      }
    } catch {
      // Non-fatal: continue with already extracted figures
    } finally {
      if (pdf) {
        try {
          await pdf.destroy();
        } catch {
          // ignore
        }
      }
    }
  }

  // Sort by正文 mentionCount descending so key highlighted supplementary figures come first
  collected.sort((a, b) => {
    if (b.mentionCount !== a.mentionCount) return b.mentionCount - a.mentionCount;
    const aHasImg = a.imageUrl || a.dataUrl ? 1 : 0;
    const bHasImg = b.imageUrl || b.dataUrl ? 1 : 0;
    return bHasImg - aHasImg;
  });

  return collected.slice(0, maxFigures);
}
