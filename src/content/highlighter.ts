import { HighlightColor, PaperHighlightNote, PaperParagraph } from '../types/paper';

interface TextSegment {
  node: Text;
  start: number;
  end: number;
}

const RANGE_START_TO_START = 0;
const RANGE_START_TO_END = 1;
const RANGE_END_TO_END = 2;
const RANGE_END_TO_START = 3;

function safeCssEscape(val: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(val);
  }
  return val.replace(/["\\]/g, '\\$&');
}

export function collectOriginalTextNodes(
  container: Element,
  doc: Document
): { segments: TextSegment[]; fullText: string } {
  const walker = doc.createTreeWalker(container, 4 /* NodeFilter.SHOW_TEXT */);
  const segments: TextSegment[] = [];
  const parts: string[] = [];
  let cursor = 0;

  let current = walker.nextNode();
  while (current) {
    const tNode = current as Text;
    const parentEl = tNode.parentElement;
    if (parentEl && !parentEl.closest('[data-paper-mentor-injected]')) {
      const len = tNode.data.length;
      if (len > 0) {
        segments.push({ node: tNode, start: cursor, end: cursor + len });
        parts.push(tNode.data);
        cursor += len;
      }
    }
    current = walker.nextNode();
  }

  return { segments, fullText: parts.join('') };
}

export function serializeRangeToHighlight(
  range: Range,
  doc: Document,
  params: {
    cacheKey: string;
    color: HighlightColor;
    note?: string;
    paragraphs?: PaperParagraph[];
  }
): PaperHighlightNote | null {
  if (range.collapsed) return null;

  const startEl =
    range.startContainer.nodeType === 1
      ? (range.startContainer as Element)
      : range.startContainer.parentElement;
  const endEl =
    range.endContainer.nodeType === 1
      ? (range.endContainer as Element)
      : range.endContainer.parentElement;

  if (
    startEl?.closest('[data-paper-mentor-injected]') ||
    endEl?.closest('[data-paper-mentor-injected]')
  ) {
    return null;
  }

  const ancestorEl =
    range.commonAncestorContainer.nodeType === 1
      ? (range.commonAncestorContainer as Element)
      : range.commonAncestorContainer.parentElement;

  const paraEl = ancestorEl?.closest('[data-paper-mentor-pid]') || null;
  const container =
    paraEl || doc.querySelector('article, main, [role="main"]') || doc.body;
  if (!container) return null;

  const { segments, fullText } = collectOriginalTextNodes(container, doc);
  if (segments.length === 0) return null;

  let selStart = -1;
  let selEnd = -1;

  for (const seg of segments) {
    const nodeRange = doc.createRange();
    nodeRange.selectNodeContents(seg.node);

    // If range starts at or after end of seg.node -> skip
    if (range.compareBoundaryPoints(RANGE_END_TO_START, nodeRange) >= 0) {
      continue;
    }
    // If range ends at or before start of seg.node -> done
    if (range.compareBoundaryPoints(RANGE_START_TO_END, nodeRange) <= 0) {
      break;
    }

    const localStart =
      range.compareBoundaryPoints(RANGE_START_TO_START, nodeRange) <= 0
        ? 0
        : range.startContainer === seg.node
          ? range.startOffset
          : 0;
    const localEnd =
      range.compareBoundaryPoints(RANGE_END_TO_END, nodeRange) >= 0
        ? seg.node.data.length
        : range.endContainer === seg.node
          ? range.endOffset
          : seg.node.data.length;

    if (selStart === -1) {
      selStart = seg.start + localStart;
    }
    selEnd = seg.start + localEnd;
  }

  if (selStart < 0 || selEnd <= selStart) return null;

  // Trim leading/trailing whitespace from offsets cleanly
  while (selStart < selEnd && /\s/.test(fullText[selStart])) selStart++;
  while (selEnd > selStart && /\s/.test(fullText[selEnd - 1])) selEnd--;

  const exact = fullText.slice(selStart, selEnd);
  if (exact.trim().length < 2) return null;

  const prefix = fullText.slice(Math.max(0, selStart - 32), selStart);
  const suffix = fullText.slice(selEnd, Math.min(fullText.length, selEnd + 32));

  const paragraphId = paraEl?.getAttribute('data-paper-mentor-pid') || undefined;
  const matchedPara = paragraphId
    ? params.paragraphs?.find((p) => p.id === paragraphId)
    : undefined;

  const now = Date.now();
  return {
    id: `hl-${now}-${Math.random().toString(36).slice(2, 7)}`,
    cacheKey: params.cacheKey,
    paragraphId,
    paragraphIndex: matchedPara?.index,
    sectionTitle: matchedPara?.sectionTitle,
    startOffset: selStart,
    endOffset: selEnd,
    exact,
    prefix,
    suffix,
    color: params.color,
    note: (params.note || '').trim(),
    createdAt: now,
    updatedAt: now,
  };
}

function commonSuffixLen(a: string, b: string): number {
  let count = 0;
  const max = Math.min(a.length, b.length);
  while (count < max && a[a.length - 1 - count] === b[b.length - 1 - count]) {
    count++;
  }
  return count;
}

function commonPrefixLen(a: string, b: string): number {
  let count = 0;
  const max = Math.min(a.length, b.length);
  while (count < max && a[count] === b[count]) {
    count++;
  }
  return count;
}

export function findBestMatchOffsets(
  fullText: string,
  item: Pick<PaperHighlightNote, 'startOffset' | 'endOffset' | 'exact' | 'prefix' | 'suffix'>
): { start: number; end: number } | null {
  // 1. Fast path: exact structural offset match
  if (
    item.startOffset >= 0 &&
    item.endOffset <= fullText.length &&
    fullText.slice(item.startOffset, item.endOffset) === item.exact
  ) {
    return { start: item.startOffset, end: item.endOffset };
  }

  // 2. Text-quote fuzzy anchor search within container
  const candidates: Array<{ start: number; end: number; score: number }> = [];
  let searchPos = 0;
  while (searchPos < fullText.length) {
    const foundIdx = fullText.indexOf(item.exact, searchPos);
    if (foundIdx === -1) break;
    const foundEnd = foundIdx + item.exact.length;

    const actualPrefix = fullText.slice(Math.max(0, foundIdx - 32), foundIdx);
    const actualSuffix = fullText.slice(foundEnd, Math.min(fullText.length, foundEnd + 32));

    let score = 0;
    if (item.prefix) score += commonSuffixLen(item.prefix, actualPrefix) * 2;
    if (item.suffix) score += commonPrefixLen(item.suffix, actualSuffix) * 2;
    score -= Math.min(20, Math.abs(foundIdx - item.startOffset) / 50);

    candidates.push({ start: foundIdx, end: foundEnd, score });
    searchPos = foundIdx + 1;
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => b.score - a.score);
    return { start: candidates[0].start, end: candidates[0].end };
  }

  // 3. Collapsed-whitespace fallback mapping
  const compactTarget = item.exact.replace(/\s+/g, '');
  if (compactTarget.length >= 4) {
    const indexMap: number[] = [];
    const compactChars: string[] = [];
    for (let i = 0; i < fullText.length; i++) {
      if (!/\s/.test(fullText[i])) {
        indexMap.push(i);
        compactChars.push(fullText[i]);
      }
    }
    const compactFull = compactChars.join('');
    const cIdx = compactFull.indexOf(compactTarget);
    if (cIdx !== -1) {
      const start = indexMap[cIdx];
      const end = indexMap[cIdx + compactTarget.length - 1] + 1;
      return { start, end };
    }
  }

  return null;
}

export function removeHighlightFromDom(highlightId: string, doc: Document): void {
  const escaped = safeCssEscape(highlightId);
  doc.querySelectorAll(`[data-hl-note-for="${escaped}"]`).forEach((el) => el.remove());

  const marks = Array.from(doc.querySelectorAll(`mark.pm-user-highlight[data-hl-id="${escaped}"]`));
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) {
      parent.insertBefore(mark.firstChild, mark);
    }
    parent.removeChild(mark);
    if (typeof (parent as Element).normalize === 'function') {
      (parent as Element).normalize();
    }
  }
}

export function applyHighlightToDom(item: PaperHighlightNote, doc: Document): boolean {
  // Idempotent refresh
  removeHighlightFromDom(item.id, doc);

  const containers: Element[] = [];
  if (item.paragraphId) {
    const primary = doc.querySelector(`[data-paper-mentor-pid="${safeCssEscape(item.paragraphId)}"]`);
    if (primary) containers.push(primary);
  }
  const fallbackRoot = doc.querySelector('article, main, [role="main"]') || doc.body;
  if (fallbackRoot && !containers.includes(fallbackRoot)) {
    containers.push(fallbackRoot);
  }

  for (const container of containers) {
    const { segments, fullText } = collectOriginalTextNodes(container, doc);
    const match = findBestMatchOffsets(fullText, item);
    if (!match) continue;

    const intersecting = segments
      .filter((seg) => seg.end > match.start && seg.start < match.end)
      .map((seg) => ({
        node: seg.node,
        localStart: Math.max(0, match.start - seg.start),
        localEnd: Math.min(seg.node.data.length, match.end - seg.start),
      }))
      .filter((slice) => slice.localEnd > slice.localStart);

    if (intersecting.length === 0) continue;

    const insertedMarks: HTMLElement[] = [];

    // Wrap in reverse order so earlier Text nodes & offsets remain completely valid
    for (let i = intersecting.length - 1; i >= 0; i--) {
      const slice = intersecting[i];
      let targetNode = slice.node;
      if (slice.localEnd < targetNode.data.length) {
        targetNode.splitText(slice.localEnd);
      }
      if (slice.localStart > 0) {
        targetNode = targetNode.splitText(slice.localStart);
      }

      const mark = doc.createElement('mark');
      mark.className = `pm-user-highlight pm-hl-${item.color}`;
      mark.setAttribute('data-hl-id', item.id);
      if (item.note) {
        mark.setAttribute('title', `📝 ${item.note}`);
      }
      const parent = targetNode.parentNode;
      if (parent) {
        parent.replaceChild(mark, targetNode);
        mark.appendChild(targetNode);
        insertedMarks.unshift(mark);
      }
    }

    if (insertedMarks.length > 0 && item.note.trim()) {
      const lastMark = insertedMarks[insertedMarks.length - 1];
      const pill = doc.createElement('span');
      pill.className = `pm-hl-note-pill pm-hl-pill-${item.color}`;
      pill.setAttribute('data-hl-note-for', item.id);
      pill.setAttribute('data-paper-mentor-injected', 'true');
      pill.setAttribute('title', `点击查看或编辑备注：\n${item.note}`);
      const preview = item.note.trim().length > 18 ? item.note.trim().slice(0, 18) + '…' : item.note.trim();
      pill.textContent = `📝 ${preview}`;
      lastMark.insertAdjacentElement('afterend', pill);
    }

    return true;
  }

  return false;
}

export function restoreAllHighlightsToDom(items: PaperHighlightNote[], doc: Document): number {
  let restored = 0;
  for (const item of items) {
    if (applyHighlightToDom(item, doc)) {
      restored++;
    }
  }
  return restored;
}

export interface LocateHighlightQuery {
  highlightId?: string;
  exact?: string;
  prefix?: string;
  suffix?: string;
  paragraphId?: string;
  startOffset?: number;
  endOffset?: number;
}

/**
 * Multi-level highlight locator:
 * 1. Existing <mark.pm-user-highlight[data-hl-id="..."]>
 * 2. Text-quote fuzzy match (paragraph container first, then article/main/body)
 * 3. Paragraph container element fallback
 */
export function locateHighlightInDom(
  doc: Document,
  query: LocateHighlightQuery
): { element: HTMLElement | null; method: 'mark' | 'text_quote' | 'paragraph' | 'none' } {
  if (query.highlightId) {
    const escaped = safeCssEscape(query.highlightId);
    const existingMark = doc.querySelector(
      `mark.pm-user-highlight[data-hl-id="${escaped}"]`
    ) as HTMLElement | null;
    if (existingMark) {
      return { element: existingMark, method: 'mark' };
    }
  }

  const containers: Element[] = [];
  if (query.paragraphId) {
    const primary = doc.querySelector(
      `[data-paper-mentor-pid="${safeCssEscape(query.paragraphId)}"]`
    );
    if (primary) containers.push(primary);
  }
  const fallbackRoot = doc.querySelector('article, main, [role="main"]') || doc.body;
  if (fallbackRoot && !containers.includes(fallbackRoot)) {
    containers.push(fallbackRoot);
  }

  const exact = (query.exact || '').trim();
  if (exact.length >= 2) {
    const matchItem = {
      startOffset: typeof query.startOffset === 'number' ? query.startOffset : -1,
      endOffset: typeof query.endOffset === 'number' ? query.endOffset : -1,
      exact,
      prefix: query.prefix || '',
      suffix: query.suffix || '',
    };

    for (const container of containers) {
      const { segments, fullText } = collectOriginalTextNodes(container, doc);
      const match = findBestMatchOffsets(fullText, matchItem);
      if (!match) continue;

      const hitSeg = segments.find((seg) => seg.end > match.start && seg.start < match.end);
      if (hitSeg?.node.parentElement) {
        return { element: hitSeg.node.parentElement, method: 'text_quote' };
      }
      return { element: container as HTMLElement, method: 'text_quote' };
    }
  }

  if (query.paragraphId) {
    const paraEl = doc.querySelector(
      `[data-paper-mentor-pid="${safeCssEscape(query.paragraphId)}"]`
    ) as HTMLElement | null;
    if (paraEl) {
      return { element: paraEl, method: 'paragraph' };
    }
  }

  return { element: null, method: 'none' };
}
