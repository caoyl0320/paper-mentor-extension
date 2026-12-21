import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { HighlightColor, PaperHighlightNote } from '../types/paper';
import {
  applyHighlightToDom,
  locateHighlightInDom,
  removeHighlightFromDom,
} from '../content/highlighter';
import {
  deletePaperAnnotation,
  getAnnotationsStorageKey,
  loadPaperAnnotations,
  loadSettings,
  saveSettings,
  upsertPaperAnnotation,
} from '../lib/storage';
import { TRANSLATE_LANGUAGES, TranslateResult } from '../lib/translate';

// Configure PDF.js worker for MV3 extension CSP safety
try {
  pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('pdf.worker.mjs');
} catch {
  // Fallback ignored outside extension runtime
}

const params = new URLSearchParams(location.search);
const pdfSrcUrl = params.get('src') || '';
const parentPaperKey = params.get('paperKey') || '';
const attachmentId = params.get('attId') || '';
const docTitle = params.get('title') || decodeURIComponent(pdfSrcUrl.split('/').pop() || 'PDF 文档');
const storageCacheKey = parentPaperKey || `pdf:${pdfSrcUrl.split('#')[0]}`;

let pdfDoc: pdfjsLib.PDFDocumentProxy | null = null;
let currentScale = 1.35;
let currentTranslateLang = 'zh-CN';
let allPaperAnnotations: PaperHighlightNote[] = [];
let pendingRange: Range | null = null;
let pendingPageNumber = 1;
const renderedPages = new Set<number>();

const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function setStatus(msg: string, isError = false) {
  const el = $('pdf-status-msg');
  el.textContent = msg;
  el.classList.toggle('error', isError);
  el.classList.toggle('hidden', !msg);
}

function normalizeUrl(u: string): string {
  return (u || '').split('#')[0].replace(/\/+$/, '');
}

function getNotesForThisPdf(): PaperHighlightNote[] {
  const normSrc = normalizeUrl(pdfSrcUrl);
  return allPaperAnnotations.filter((n) => {
    if (parentPaperKey) {
      return n.sourceType === 'pdf' && normalizeUrl(n.sourceUrl || '') === normSrc;
    }
    return true;
  });
}

function getPageAnnotations(pageNumber: number): PaperHighlightNote[] {
  return getNotesForThisPdf().filter((n) => (n.pageNumber || 1) === pageNumber);
}

function restorePageHighlights(pageNumber: number) {
  const pageEl = document.querySelector(`.pm-pdf-page[data-page-number="${pageNumber}"]`);
  const textLayer = pageEl?.querySelector('.textLayer');
  if (!textLayer) return;

  const items = getPageAnnotations(pageNumber);
  for (const item of items) {
    // Scope applyHighlightToDom cleanly by using paragraphId = "pdf-page-<N>"
    applyHighlightToDom({ ...item, paragraphId: `pdf-page-${pageNumber}` }, document);
  }
}

function renderSidebarAnnotations() {
  const listEl = $('pdf-ann-list');
  const countEl = $('pdf-ann-count');
  const items = getNotesForThisPdf().sort(
    (a, b) => (a.pageNumber || 1) - (b.pageNumber || 1) || a.createdAt - b.createdAt
  );
  countEl.textContent = String(items.length);

  if (items.length === 0) {
    listEl.innerHTML =
      '<div style="color:#64748b;font-size:12px;text-align:center;padding:18px 8px;">暂无本 PDF 批注<br/>请在右侧拖选文字高亮或写备注</div>';
    return;
  }

  const dots: Record<HighlightColor, string> = {
    yellow: '🟡',
    green: '🟢',
    blue: '🔵',
    pink: '🩷',
  };

  listEl.innerHTML = items
    .map(
      (n) => `
        <div class="pdf-ann-card color-${n.color}" data-sb-hl="${escapeHtml(n.id)}" data-sb-page="${n.pageNumber || 1}">
          <div class="pdf-ann-meta">
            <span>${dots[n.color] || '🟡'} 第 ${n.pageNumber || 1} 页</span>
            <span>${new Date(n.updatedAt).toLocaleDateString('zh-CN')}</span>
          </div>
          <div class="pdf-ann-quote">“${escapeHtml(n.exact.slice(0, 140))}${n.exact.length > 140 ? '…' : ''}”</div>
          ${n.note ? `<div class="pdf-ann-note">📝 ${escapeHtml(n.note)}</div>` : ''}
        </div>
      `
    )
    .join('');

  listEl.querySelectorAll('[data-sb-hl]').forEach((card) => {
    card.addEventListener('click', () => {
      const id = card.getAttribute('data-sb-hl') || '';
      const pageNum = Number(card.getAttribute('data-sb-page') || 1);
      const item = items.find((i) => i.id === id);
      locatePdfHighlight({ highlightId: id, pageNumber: pageNum, exact: item?.exact });
    });
  });
}

async function renderSinglePage(pageNumber: number) {
  if (!pdfDoc || renderedPages.has(pageNumber)) return;
  const pageEl = document.querySelector(
    `.pm-pdf-page[data-page-number="${pageNumber}"]`
  ) as HTMLElement | null;
  if (!pageEl) return;

  renderedPages.add(pageNumber);
  const page = await pdfDoc.getPage(pageNumber);
  const viewport = page.getViewport({ scale: currentScale });
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  pageEl.style.width = `${Math.floor(viewport.width)}px`;
  pageEl.style.height = `${Math.floor(viewport.height)}px`;
  pageEl.style.setProperty('--scale-factor', String(currentScale));

  pageEl.innerHTML = '';
  const badge = document.createElement('div');
  badge.className = 'pm-pdf-page-badge';
  badge.textContent = `P.${pageNumber}`;
  pageEl.appendChild(badge);

  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width * dpr);
  canvas.height = Math.floor(viewport.height * dpr);
  canvas.style.width = `${Math.floor(viewport.width)}px`;
  canvas.style.height = `${Math.floor(viewport.height)}px`;
  pageEl.appendChild(canvas);

  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.scale(dpr, dpr);
    await page.render({ canvasContext: ctx, viewport }).promise;
  }

  const textLayerDiv = document.createElement('div');
  textLayerDiv.className = 'textLayer';
  textLayerDiv.setAttribute('data-paper-mentor-pid', `pdf-page-${pageNumber}`);
  textLayerDiv.style.width = `${Math.floor(viewport.width)}px`;
  textLayerDiv.style.height = `${Math.floor(viewport.height)}px`;
  pageEl.appendChild(textLayerDiv);

  const textContent = await page.getTextContent();
  const tl = new pdfjsLib.TextLayer({
    textContentSource: textContent,
    container: textLayerDiv,
    viewport,
  });
  await tl.render();

  restorePageHighlights(pageNumber);
}

async function renderAllPages() {
  if (!pdfDoc) return;
  const container = $('pdf-pages-container');
  container.innerHTML = '';
  renderedPages.clear();

  const firstPage = await pdfDoc.getPage(1);
  const defaultVp = firstPage.getViewport({ scale: currentScale });

  for (let i = 1; i <= pdfDoc.numPages; i++) {
    const pageDiv = document.createElement('div');
    pageDiv.className = 'pm-pdf-page';
    pageDiv.setAttribute('data-page-number', String(i));
    pageDiv.style.width = `${Math.floor(defaultVp.width)}px`;
    pageDiv.style.height = `${Math.floor(defaultVp.height)}px`;
    container.appendChild(pageDiv);
  }

  $('span-zoom-val').textContent = `${Math.round(currentScale * 100)}%`;

  // Render first 3 pages immediately for snappy startup, then lazy render remaining pages on scroll
  const initialCount = Math.min(3, pdfDoc.numPages);
  for (let i = 1; i <= initialCount; i++) {
    await renderSinglePage(i);
  }

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          const p = Number(entry.target.getAttribute('data-page-number') || 0);
          if (p >= 1) renderSinglePage(p);
        }
      }
    },
    { root: $('pdf-viewport'), rootMargin: '600px 0px' }
  );

  container.querySelectorAll('.pm-pdf-page').forEach((el) => observer.observe(el));
}

function flashPdfElement(el: HTMLElement) {
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.remove('pm-locate-flash');
  void el.offsetWidth;
  el.classList.add('pm-locate-flash');
  setTimeout(() => el.classList.remove('pm-locate-flash'), 3500);
}

async function locatePdfHighlight(query: {
  highlightId?: string;
  pageNumber?: number;
  exact?: string;
}): Promise<boolean> {
  if (!pdfDoc) return false;
  const targetPage = Math.min(pdfDoc.numPages, Math.max(1, Number(query.pageNumber || 1)));
  ($('input-page-num') as HTMLInputElement).value = String(targetPage);

  const pageEl = document.querySelector(
    `.pm-pdf-page[data-page-number="${targetPage}"]`
  ) as HTMLElement | null;
  if (pageEl) {
    pageEl.scrollIntoView({ behavior: 'auto', block: 'start' });
  }
  await renderSinglePage(targetPage);
  restorePageHighlights(targetPage);

  const res = locateHighlightInDom(document, {
    highlightId: query.highlightId,
    paragraphId: `pdf-page-${targetPage}`,
    exact: query.exact,
  });

  if (res.element) {
    flashPdfElement(res.element);
    return true;
  }
  if (pageEl) {
    flashPdfElement(pageEl);
    return true;
  }
  return false;
}

function hideSelectionToolbar() {
  document.getElementById('pm-selection-toolbar')?.remove();
}

function closeHighlightEditor() {
  document.getElementById('pm-highlight-editor')?.remove();
}

function closeTranslatePopover() {
  document.getElementById('pm-translate-popover')?.remove();
}

function serializePdfRange(range: Range, pageNumber: number, color: HighlightColor, note = ''): PaperHighlightNote | null {
  const exact = range.toString().replace(/\s+/g, ' ').trim();
  if (exact.length < 2) return null;

  const textLayer = document.querySelector(
    `.pm-pdf-page[data-page-number="${pageNumber}"] .textLayer`
  );
  const fullText = (textLayer?.textContent || '').replace(/\s+/g, ' ');
  const idx = fullText.indexOf(exact);
  const startOffset = idx >= 0 ? idx : 0;
  const endOffset = startOffset + exact.length;
  const now = Date.now();

  return {
    id: `pdf-hl-${now}-${Math.random().toString(36).slice(2, 7)}`,
    cacheKey: storageCacheKey,
    paragraphId: `pdf-page-${pageNumber}`,
    sectionTitle: `${docTitle} · 第 ${pageNumber} 页`,
    startOffset,
    endOffset,
    exact,
    prefix: fullText.slice(Math.max(0, startOffset - 28), startOffset),
    suffix: fullText.slice(endOffset, Math.min(fullText.length, endOffset + 28)),
    color,
    note: note.trim(),
    createdAt: now,
    updatedAt: now,
    sourceType: 'pdf',
    sourceUrl: normalizeUrl(pdfSrcUrl),
    attachmentId: attachmentId || undefined,
    attachmentTitle: docTitle,
    pageNumber,
  };
}

async function createPdfHighlightFromPending(color: HighlightColor, openEditor: boolean, initialNote = '') {
  if (!pendingRange) return;
  const item = serializePdfRange(pendingRange, pendingPageNumber, color, initialNote);
  pendingRange = null;
  window.getSelection()?.removeAllRanges();
  hideSelectionToolbar();
  if (!item) return;

  allPaperAnnotations = await upsertPaperAnnotation(storageCacheKey, item);
  restorePageHighlights(item.pageNumber || 1);
  renderSidebarAnnotations();

  if (openEditor) {
    const markEl = document.querySelector(
      `mark.pm-user-highlight[data-hl-id="${CSS.escape(item.id)}"]`
    ) as HTMLElement | null;
    if (markEl) {
      openPdfHighlightEditor(item, markEl);
    }
  }
}

function openPdfHighlightEditor(item: PaperHighlightNote, anchorEl: HTMLElement) {
  closeHighlightEditor();
  closeTranslatePopover();
  const rect = anchorEl.getBoundingClientRect();
  const top = Math.min(window.innerHeight - 230, Math.max(56, rect.bottom + 8));
  const left = Math.min(window.innerWidth - 340, Math.max(12, rect.left));

  const ed = document.createElement('div');
  ed.id = 'pm-highlight-editor';
  ed.setAttribute('data-paper-mentor-injected', 'true');
  ed.style.top = `${top}px`;
  ed.style.left = `${left}px`;

  let selectedColor: HighlightColor = item.color;
  const colors: Array<{ key: HighlightColor; dot: string }> = [
    { key: 'yellow', dot: '🟡' },
    { key: 'green', dot: '🟢' },
    { key: 'blue', dot: '🔵' },
    { key: 'pink', dot: '🩷' },
  ];

  ed.innerHTML = `
    <div class="pm-ed-head">
      <span class="pm-ed-title">📝 PDF 批注 · 第 ${item.pageNumber || 1} 页</span>
      <div class="pm-ed-colors">
        ${colors.map((c) => `<button type="button" class="pm-ed-color-btn ${c.key === selectedColor ? 'active' : ''}" data-ed-c="${c.key}">${c.dot}</button>`).join('')}
      </div>
      <button type="button" class="pm-ed-close">✕</button>
    </div>
    <div class="pm-ed-quote">“${escapeHtml(item.exact.slice(0, 140))}”</div>
    <textarea class="pm-ed-textarea" rows="3" placeholder="写下你的批注或疑问（自动同步至主论文「笔记」栏）...">${escapeHtml(item.note)}</textarea>
    <div class="pm-ed-actions">
      <button type="button" class="pm-ed-btn pm-ed-del">🗑️ 删除</button>
      <button type="button" class="pm-ed-btn pm-ed-save" style="margin-left:auto;">💾 保存备注</button>
    </div>
  `;
  document.body.appendChild(ed);

  const textarea = ed.querySelector('.pm-ed-textarea') as HTMLTextAreaElement;
  textarea.focus();

  ed.querySelector('.pm-ed-close')?.addEventListener('click', closeHighlightEditor);
  ed.querySelectorAll('[data-ed-c]').forEach((b) => {
    b.addEventListener('click', () => {
      selectedColor = (b.getAttribute('data-ed-c') as HighlightColor) || 'yellow';
      ed.querySelectorAll('[data-ed-c]').forEach((x) =>
        x.classList.toggle('active', x.getAttribute('data-ed-c') === selectedColor)
      );
    });
  });

  ed.querySelector('.pm-ed-save')?.addEventListener('click', async () => {
    const updated: PaperHighlightNote = {
      ...item,
      color: selectedColor,
      note: textarea.value.trim(),
      updatedAt: Date.now(),
    };
    allPaperAnnotations = await upsertPaperAnnotation(storageCacheKey, updated);
    restorePageHighlights(item.pageNumber || 1);
    renderSidebarAnnotations();
    closeHighlightEditor();
  });

  ed.querySelector('.pm-ed-del')?.addEventListener('click', async () => {
    removeHighlightFromDom(item.id, document);
    allPaperAnnotations = await deletePaperAnnotation(storageCacheKey, item.id);
    renderSidebarAnnotations();
    closeHighlightEditor();
  });
}

function openPdfTranslatePopover(sourceText: string, anchorRect: DOMRect) {
  closeTranslatePopover();
  hideSelectionToolbar();
  const top = Math.min(window.innerHeight - 280, Math.max(56, anchorRect.bottom + 8));
  const left = Math.min(window.innerWidth - 340, Math.max(12, anchorRect.left));

  const pop = document.createElement('div');
  pop.id = 'pm-translate-popover';
  pop.setAttribute('data-paper-mentor-injected', 'true');
  pop.style.top = `${top}px`;
  pop.style.left = `${left}px`;

  const optionsHtml = TRANSLATE_LANGUAGES.map(
    (l) => `<option value="${escapeHtml(l.code)}" ${l.code === currentTranslateLang ? 'selected' : ''}>${escapeHtml(l.label)} (${escapeHtml(l.nativeName)})</option>`
  ).join('');

  pop.innerHTML = `
    <div class="pm-tr-head">
      <span class="pm-tr-title">🌐 PDF 翻译</span>
      <select class="pm-tr-lang-select">${optionsHtml}</select>
      <button type="button" class="pm-tr-close">✕</button>
    </div>
    <div class="pm-tr-source">${escapeHtml(sourceText.slice(0, 220))}</div>
    <div class="pm-tr-result">⏳ 正在翻译...</div>
    <div class="pm-tr-dict" style="display:none;"></div>
    <div class="pm-tr-actions">
      <button type="button" class="pm-ed-btn" data-tr-act="copy">📋 复制</button>
      <button type="button" class="pm-ed-btn pm-ed-save" data-tr-act="note">📝 存入备注</button>
      <span class="pm-tr-meta"></span>
    </div>
  `;
  document.body.appendChild(pop);

  const selectEl = pop.querySelector('.pm-tr-lang-select') as HTMLSelectElement;
  const resultEl = pop.querySelector('.pm-tr-result') as HTMLElement;
  const dictEl = pop.querySelector('.pm-tr-dict') as HTMLElement;
  const metaEl = pop.querySelector('.pm-tr-meta') as HTMLElement;
  let lastTranslated = '';

  const run = async (lang: string) => {
    resultEl.textContent = '⏳ 正在翻译...';
    dictEl.style.display = 'none';
    try {
      const resp = await chrome.runtime.sendMessage({
        type: 'TRANSLATE_TEXT',
        text: sourceText,
        targetLang: lang,
      });
      if (!resp?.ok || !resp.result) throw new Error(resp?.error || '翻译失败');
      const res = resp.result as TranslateResult;
      lastTranslated = res.translatedText;
      resultEl.textContent = res.translatedText;
      metaEl.textContent = `${res.detectedSourceLang || ''} → ${lang}`;
      if (res.dictEntries?.length) {
        dictEl.innerHTML = res.dictEntries
          .map((d) => `<div><span class="pm-tr-pos">${escapeHtml(d.pos)}</span>${escapeHtml(d.terms.join('；'))}</div>`)
          .join('');
        dictEl.style.display = 'block';
      }
    } catch (err) {
      resultEl.textContent = `❌ ${(err as Error).message || err}`;
    }
  };

  pop.querySelector('.pm-tr-close')?.addEventListener('click', closeTranslatePopover);
  selectEl.addEventListener('change', async () => {
    currentTranslateLang = selectEl.value;
    ($('sel-pdf-trans-lang') as HTMLSelectElement).value = currentTranslateLang;
    const s = await loadSettings();
    await saveSettings({ ...s, translateTargetLang: currentTranslateLang });
    run(currentTranslateLang);
  });
  pop.querySelector('[data-tr-act="copy"]')?.addEventListener('click', async () => {
    if (lastTranslated) await navigator.clipboard.writeText(lastTranslated).catch(() => {});
  });
  pop.querySelector('[data-tr-act="note"]')?.addEventListener('click', async () => {
    await createPdfHighlightFromPending('blue', false, lastTranslated ? `[译] ${lastTranslated}` : '');
    closeTranslatePopover();
  });

  run(currentTranslateLang);
}

function showSelectionToolbar(range: Range) {
  hideSelectionToolbar();
  const rect = range.getBoundingClientRect();
  if (!rect || (rect.width === 0 && rect.height === 0)) return;

  const bar = document.createElement('div');
  bar.id = 'pm-selection-toolbar';
  bar.setAttribute('data-paper-mentor-injected', 'true');
  bar.style.top = `${Math.max(54, rect.top - 42)}px`;
  bar.style.left = `${Math.min(window.innerWidth - 310, Math.max(12, rect.left + rect.width / 2 - 150))}px`;
  bar.innerHTML = `
    <button type="button" class="pm-sel-color" data-c="yellow" title="黄色高亮">🟡</button>
    <button type="button" class="pm-sel-color" data-c="green" title="绿色高亮">🟢</button>
    <button type="button" class="pm-sel-color" data-c="blue" title="蓝色高亮">🔵</button>
    <button type="button" class="pm-sel-color" data-c="pink" title="粉色高亮">🩷</button>
    <span class="pm-sel-sep"></span>
    <button type="button" class="pm-sel-action" data-a="trans">🌐 翻译</button>
    <button type="button" class="pm-sel-action" data-a="note">📝 备注</button>
  `;

  bar.addEventListener('mousedown', (e) => e.preventDefault());
  bar.querySelectorAll('[data-c]').forEach((btn) => {
    btn.addEventListener('click', () => {
      createPdfHighlightFromPending((btn.getAttribute('data-c') as HighlightColor) || 'yellow', false);
    });
  });
  bar.querySelector('[data-a="trans"]')?.addEventListener('click', () => {
    const txt = pendingRange?.toString().trim() || '';
    if (txt) openPdfTranslatePopover(txt, rect);
  });
  bar.querySelector('[data-a="note"]')?.addEventListener('click', () => {
    createPdfHighlightFromPending('yellow', true);
  });
  document.body.appendChild(bar);
}

async function fetchPdfBytes(url: string): Promise<ArrayBuffer> {
  try {
    const r = await fetch(url);
    if (r.ok) return await r.arrayBuffer();
  } catch {
    // Try with credentials
  }
  const r2 = await fetch(url, { credentials: 'include' });
  if (!r2.ok) {
    throw new Error(`无法下载 PDF（HTTP ${r2.status}），可点击右上角「↗ 原文件」查看。`);
  }
  return await r2.arrayBuffer();
}

async function bootstrap() {
  document.title = `📖 ${docTitle} · PaperMentor`;
  $('pdf-doc-title').textContent = docTitle;
  $('pdf-doc-title').setAttribute('title', pdfSrcUrl);

  const settings = await loadSettings();
  currentTranslateLang = settings.translateTargetLang || 'zh-CN';
  const langSel = $('sel-pdf-trans-lang') as HTMLSelectElement;
  langSel.innerHTML = TRANSLATE_LANGUAGES.map(
    (l) => `<option value="${escapeHtml(l.code)}" ${l.code === currentTranslateLang ? 'selected' : ''}>${escapeHtml(l.label)}</option>`
  ).join('');
  langSel.addEventListener('change', async () => {
    currentTranslateLang = langSel.value;
    const s = await loadSettings();
    await saveSettings({ ...s, translateTargetLang: currentTranslateLang });
  });

  $('btn-toggle-sidebar').addEventListener('click', () => {
    $('pdf-sidebar').classList.toggle('collapsed');
  });
  $('btn-open-orig-pdf').addEventListener('click', () => {
    if (pdfSrcUrl) window.open(pdfSrcUrl, '_blank', 'noopener');
  });

  $('btn-prev-page').addEventListener('click', () => {
    const input = $('input-page-num') as HTMLInputElement;
    const p = Math.max(1, Number(input.value || 1) - 1);
    input.value = String(p);
    locatePdfHighlight({ pageNumber: p });
  });
  $('btn-next-page').addEventListener('click', () => {
    if (!pdfDoc) return;
    const input = $('input-page-num') as HTMLInputElement;
    const p = Math.min(pdfDoc.numPages, Number(input.value || 1) + 1);
    input.value = String(p);
    locatePdfHighlight({ pageNumber: p });
  });
  $('input-page-num').addEventListener('change', () => {
    const p = Number(($('input-page-num') as HTMLInputElement).value || 1);
    locatePdfHighlight({ pageNumber: p });
  });

  $('btn-zoom-in').addEventListener('click', () => {
    currentScale = Math.min(2.6, Math.round((currentScale + 0.2) * 100) / 100);
    renderAllPages();
  });
  $('btn-zoom-out').addEventListener('click', () => {
    currentScale = Math.max(0.7, Math.round((currentScale - 0.2) * 100) / 100);
    renderAllPages();
  });
  $('btn-zoom-fit').addEventListener('click', async () => {
    if (!pdfDoc) return;
    const first = await pdfDoc.getPage(1);
    const vp = first.getViewport({ scale: 1 });
    const avail = Math.max(320, $('pdf-viewport').clientWidth - 60);
    currentScale = Math.round((avail / vp.width) * 100) / 100;
    renderAllPages();
  });

  // Selection & highlight click interactions
  document.addEventListener('mouseup', (e) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-paper-mentor-injected]')) return;
    setTimeout(() => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        hideSelectionToolbar();
        return;
      }
      if (sel.toString().trim().length < 2) {
        hideSelectionToolbar();
        return;
      }
      const range = sel.getRangeAt(0);
      const anchorEl =
        range.startContainer.nodeType === 1
          ? (range.startContainer as Element)
          : range.startContainer.parentElement;
      const pageEl = anchorEl?.closest('.pm-pdf-page');
      if (!pageEl) {
        hideSelectionToolbar();
        return;
      }
      pendingPageNumber = Number(pageEl.getAttribute('data-page-number') || 1);
      pendingRange = range.cloneRange();
      showSelectionToolbar(range);
    }, 15);
  });

  document.addEventListener('mousedown', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target?.closest('#pm-selection-toolbar')) hideSelectionToolbar();
    if (
      !target?.closest('#pm-highlight-editor') &&
      !target?.closest('.pm-user-highlight') &&
      !target?.closest('.pm-hl-note-pill')
    ) {
      closeHighlightEditor();
    }
    if (!target?.closest('#pm-translate-popover') && !target?.closest('[data-a="trans"]')) {
      closeTranslatePopover();
    }
  });

  document.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    const markEl = target?.closest('.pm-user-highlight') as HTMLElement | null;
    const pillEl = target?.closest('.pm-hl-note-pill') as HTMLElement | null;
    const hlId = markEl?.getAttribute('data-hl-id') || pillEl?.getAttribute('data-hl-note-for');
    if (!hlId) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 1) return;
    const item = allPaperAnnotations.find((a) => a.id === hlId);
    if (item && (markEl || pillEl)) {
      e.preventDefault();
      e.stopPropagation();
      openPdfHighlightEditor(item, (markEl || pillEl)!);
    }
  });

  if (!pdfSrcUrl) {
    setStatus('缺少 PDF 文件链接参数 (?src=...)', true);
    return;
  }

  try {
    allPaperAnnotations = await loadPaperAnnotations(storageCacheKey);
    renderSidebarAnnotations();

    const bytes = await fetchPdfBytes(pdfSrcUrl);
    pdfDoc = await pdfjsLib.getDocument({ data: new Uint8Array(bytes) }).promise;
    $('span-page-count').textContent = String(pdfDoc.numPages);
    try {
      const firstPage = await pdfDoc.getPage(1);
      const vp1 = firstPage.getViewport({ scale: 1 });
      const avail = Math.max(360, $('pdf-viewport').clientWidth - 48);
      currentScale = Math.round(Math.min(1.35, Math.max(0.85, avail / vp1.width)) * 100) / 100;
    } catch {
      // Keep default scale
    }
    setStatus('');
    await renderAllPages();

    // Handle initial locate hash/query params if passed
    const initHighlightId = params.get('hl');
    const initPage = Number(params.get('page') || 0);
    if (initHighlightId || initPage > 0) {
      await locatePdfHighlight({
        highlightId: initHighlightId || undefined,
        pageNumber: initPage || 1,
      });
    }
  } catch (err) {
    setStatus(`加载 PDF 失败：${(err as Error).message || err}`, true);
  }

  // Listen to storage sync and runtime locate messages from Side Panel
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    const key = getAnnotationsStorageKey(storageCacheKey);
    if (!changes[key]) return;
    allPaperAnnotations = Array.isArray(changes[key].newValue) ? changes[key].newValue : [];
    renderSidebarAnnotations();
    for (const p of renderedPages) {
      restorePageHighlights(p);
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'PDF_LOCATE_HIGHLIGHT') {
      locatePdfHighlight({
        highlightId: msg.highlightId,
        pageNumber: msg.pageNumber,
        exact: msg.exact,
      }).then((ok) => sendResponse({ ok }));
      return true;
    }
    if (msg?.type === 'PDF_GET_INFO') {
      sendResponse({
        ok: true,
        src: pdfSrcUrl,
        paperKey: parentPaperKey,
        title: docTitle,
        pageCount: pdfDoc?.numPages || 0,
      });
      return true;
    }
    return false;
  });
}

bootstrap().catch(console.error);
