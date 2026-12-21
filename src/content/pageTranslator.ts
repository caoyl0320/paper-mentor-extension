export type PageTranslateMode = 'bilingual' | 'replace';

export interface PageTranslationState {
  active: boolean;
  targetLang: string;
  mode: PageTranslateMode;
  translatedCount: number;
}

const state: PageTranslationState = {
  active: false,
  targetLang: 'zh-CN',
  mode: 'bilingual',
  translatedCount: 0,
};

const originalHtmlMap = new WeakMap<HTMLElement, string>();
const replacedElements = new Set<HTMLElement>();

const SKIP_SELECTOR = [
  '[data-paper-mentor-injected]',
  'script',
  'style',
  'noscript',
  'code',
  'pre',
  'math',
  '.MathJax',
  '.katex',
  '.mjx-container',
  'nav',
  'header',
  'footer',
  'aside',
].join(', ');

export function collectTranslatableBlocks(doc: Document): HTMLElement[] {
  const root =
    doc.querySelector('article, main, [role="main"]') || doc.body;
  if (!root) return [];

  const candidates = Array.from(
    root.querySelectorAll('h1, h2, h3, h4, p, li, figcaption, td, th, blockquote')
  ) as HTMLElement[];

  const result: HTMLElement[] = [];
  const seen = new Set<HTMLElement>();

  for (const el of candidates) {
    if (seen.has(el)) continue;
    if (el.closest(SKIP_SELECTOR)) continue;
    // Skip nested block elements that already contain translatable children
    if (el.tagName === 'LI' && el.querySelector('p, h1, h2, h3, h4, blockquote')) continue;
    if (el.tagName === 'BLOCKQUOTE' && el.querySelector('p')) continue;

    // Extract text excluding any injected elements
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('[data-paper-mentor-injected]').forEach((n) => n.remove());
    const txt = (clone.textContent || '').replace(/\s+/g, ' ').trim();
    if (txt.length < 4) continue;
    // Skip pure numbers/symbols/DOIs
    if (/^[\d\s.,;:()[\]{}\-–—/=+×%<>±]+$/.test(txt)) continue;

    seen.add(el);
    result.push(el);
  }

  return result;
}

export function getPageTranslationState(): PageTranslationState {
  return { ...state };
}

export function restorePageTranslation(doc: Document): PageTranslationState {
  doc.querySelectorAll('.pm-trans-block').forEach((el) => el.remove());

  for (const el of replacedElements) {
    const orig = originalHtmlMap.get(el);
    if (orig !== undefined) {
      el.innerHTML = orig;
      el.removeAttribute('data-pm-translated');
      originalHtmlMap.delete(el);
    }
  }
  replacedElements.clear();

  // Also restore any element that still carries data-pm-orig-html
  doc.querySelectorAll('[data-pm-orig-html]').forEach((el) => {
    const htmlEl = el as HTMLElement;
    const orig = htmlEl.getAttribute('data-pm-orig-html');
    if (orig !== null) {
      htmlEl.innerHTML = orig;
      htmlEl.removeAttribute('data-pm-orig-html');
      htmlEl.removeAttribute('data-pm-translated');
    }
  });

  state.active = false;
  state.translatedCount = 0;
  return getPageTranslationState();
}

export async function applyPageTranslation(
  doc: Document,
  targetLang: string,
  mode: PageTranslateMode,
  translateBatchFn: (texts: string[], lang: string) => Promise<string[]>,
  onProgress?: (done: number, total: number) => void
): Promise<PageTranslationState> {
  // Always restore cleanly before applying a new language or mode
  restorePageTranslation(doc);

  const blocks = collectTranslatableBlocks(doc);
  if (blocks.length === 0) {
    state.active = true;
    state.targetLang = targetLang;
    state.mode = mode;
    state.translatedCount = 0;
    return getPageTranslationState();
  }

  // Gather texts without injected PaperMentor nodes
  const texts = blocks.map((el) => {
    const clone = el.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('[data-paper-mentor-injected]').forEach((n) => n.remove());
    return (clone.textContent || '').replace(/\s+/g, ' ').trim();
  });

  const batchSize = 14;
  let done = 0;

  for (let i = 0; i < blocks.length; i += batchSize) {
    const sliceBlocks = blocks.slice(i, i + batchSize);
    const sliceTexts = texts.slice(i, i + batchSize);
    const translatedSlice = await translateBatchFn(sliceTexts, targetLang);

    for (let j = 0; j < sliceBlocks.length; j++) {
      const el = sliceBlocks[j];
      const translated = (translatedSlice[j] || '').trim();
      if (!translated) continue;

      if (mode === 'bilingual') {
        const div = doc.createElement('div');
        div.className = 'pm-trans-block';
        div.setAttribute('data-paper-mentor-injected', 'true');
        div.setAttribute('data-pm-trans-lang', targetLang);
        div.textContent = translated;
        el.insertAdjacentElement('afterend', div);
      } else {
        if (!originalHtmlMap.has(el)) {
          originalHtmlMap.set(el, el.innerHTML);
          el.setAttribute('data-pm-orig-html', el.innerHTML);
        }
        el.textContent = translated;
        el.setAttribute('data-pm-translated', targetLang);
        replacedElements.add(el);
      }
      done++;
    }
    onProgress?.(done, blocks.length);
  }

  state.active = true;
  state.targetLang = targetLang;
  state.mode = mode;
  state.translatedCount = done;
  return getPageTranslationState();
}
