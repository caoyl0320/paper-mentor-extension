import { ExtractedPaper, PaperFigure, PaperParagraph } from '../types/paper';

const IGNORED_SECTION_PATTERNS = [
  /^references?$/i,
  /^bibliography$/i,
  /^acknowledg(e)?ments?$/i,
  /^author\s+information$/i,
  /^author\s+contributions?$/i,
  /^ethics\s+declarations?$/i,
  /^competing\s+interests?$/i,
  /^declaration\s+of\s+interests?$/i,
  /^conflict\s+of\s+interest$/i,
  /^peer\s+review$/i,
  /^additional\s+information$/i,
  /^supplementary\s+(information|material|data)$/i,
  /^source\s+data$/i,
  /^rights\s+and\s+permissions$/i,
  /^about\s+this\s+article$/i,
  /^inline\s+recommendations$/i,
  /^data\s+availability$/i,
  /^code\s+availability$/i,
  /^funding$/i,
  /^cited\s+by$/i,
  /^similar\s+articles$/i,
  /^publication\s+history$/i,
];

function isIgnoredSection(title: string): boolean {
  const clean = title.trim().replace(/^\d+[\.\s]*/, '');
  return IGNORED_SECTION_PATTERNS.some((re) => re.test(clean));
}

function classifySection(title: string): PaperParagraph['sectionCategory'] {
  const t = title.toLowerCase();
  if (/abstract|summary|摘要/.test(t)) return 'abstract';
  if (/introduction|background|overview/.test(t)) return 'intro';
  if (/result|finding|observation/.test(t)) return 'results';
  if (/discussion|conclusion|perspective|implication|limitation/.test(t)) return 'discussion';
  if (/method|material|experimental|procedure|protocol|star\s*methods|statistical/.test(t)) {
    return 'methods';
  }
  return 'other';
}

function cleanText(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.replace(/\s+/g, ' ').trim();
}

function toAbsoluteUrl(rawUrl: string | null | undefined, pageUrl: string): string {
  if (!rawUrl) return '';
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('data:')) return trimmed;
  try {
    if (trimmed.startsWith('//')) {
      return 'https:' + trimmed;
    }
    return new URL(trimmed, pageUrl).href;
  } catch {
    return trimmed;
  }
}

export function detectPublisher(hostname: string): string {
  const h = hostname.toLowerCase();
  if (h.includes('nature.com')) return 'Nature Portfolio';
  if (h.includes('springer.com') || h.includes('biomedcentral.com')) return 'Springer Nature';
  if (h.includes('cell.com')) return 'Cell Press';
  if (h.includes('sciencedirect.com')) return 'ScienceDirect (Elsevier)';
  if (h.includes('pmc.ncbi.nlm.nih.gov') || h.includes('ncbi.nlm.nih.gov')) return 'PubMed Central (NIH)';
  if (h.includes('pubmed.ncbi.nlm.nih.gov')) return 'PubMed';
  if (h.includes('pnas.org')) return 'PNAS';
  if (h.includes('embopress.org')) return 'EMBO Press';
  if (h.includes('science.org')) return 'Science (AAAS)';
  if (h.includes('wiley.com')) return 'Wiley Online Library';
  if (h.includes('biorxiv.org')) return 'bioRxiv';
  if (h.includes('medrxiv.org')) return 'medRxiv';
  if (h.includes('elifesciences.org')) return 'eLife';
  if (h.includes('arxiv.org') || h.includes('ar5iv')) return 'arXiv';
  if (h.includes('mdpi.com')) return 'MDPI';
  if (h.includes('frontiersin.org')) return 'Frontiers';
  if (h.includes('oup.com')) return 'Oxford Academic';
  return hostname;
}

export function upgradeToHighResUrl(thumbUrl: string, figureEl: Element, pageUrl: string): string {
  // 1. Check explicit high-res / full-size image links or data attributes inside <figure>
  const highResAttrSelectors = [
    'img[data-high-res-src]',
    'img[data-lg-src]',
    'img[data-full-src]',
    'img[data-zoom-src]',
    'img[data-original]',
  ];
  for (const sel of highResAttrSelectors) {
    const el = figureEl.querySelector(sel);
    if (el) {
      for (const attr of ['data-high-res-src', 'data-lg-src', 'data-full-src', 'data-zoom-src', 'data-original']) {
        const val = el.getAttribute(attr);
        if (val) return toAbsoluteUrl(val, pageUrl);
      }
    }
  }

  // Check direct anchor links pointing to high-res image files (.large.jpg, _lrg.jpg, _hi-res, etc.)
  const anchors = Array.from(figureEl.querySelectorAll('a[href]'));
  for (const a of anchors) {
    const href = a.getAttribute('href') || '';
    if (/\.(png|jpe?g|webp)(\?.*)?$/i.test(href) && /(large|_lrg|full|hi-res|high|original|download)/i.test(href + ' ' + a.className + ' ' + a.textContent)) {
      return toAbsoluteUrl(href, pageUrl);
    }
  }

  if (!thumbUrl) return '';

  // 2. SpringerNature / Nature Portfolio CDN:
  // https://media.springernature.com/lw685/springer-static/image/... -> /full/
  if (thumbUrl.includes('media.springernature.com/')) {
    const upgraded = thumbUrl
      .replace(/\/(lw\d+|m\d+|w\d+)\//, '/full/')
      .replace(/\?as=webp$/i, '');
    return upgraded;
  }

  // 3. Elsevier / ScienceDirect / Cell Press CDN (ars.els-cdn.com):
  // 1-s2.0-S...-gr1.jpg -> 1-s2.0-S...-gr1_lrg.jpg
  if (thumbUrl.includes('els-cdn.com/') && /-gr\d+\.(jpg|gif|png)$/i.test(thumbUrl)) {
    return thumbUrl.replace(/(-gr\d+)\.(jpg|gif|png)$/i, '$1_lrg.jpg');
  }

  // 4. bioRxiv / medRxiv / HighWire:
  // F1.medium.gif -> F1.large.jpg
  if (/\.medium\.(gif|jpg|png)$/i.test(thumbUrl)) {
    return thumbUrl.replace(/\.medium\.(gif|jpg|png)$/i, '.large.jpg');
  }

  // 5. PubMed Central (PMC):
  if (thumbUrl.includes('ncbi.nlm.nih.gov') && /\.gif$/i.test(thumbUrl)) {
    return thumbUrl.replace(/\.gif$/i, '.jpg');
  }

  // 6. eLife IIIF image server:
  if (thumbUrl.includes('iiif.elifesciences.org') && /\/full\/\d+,?\//.test(thumbUrl)) {
    return thumbUrl.replace(/\/full\/\d+,?\//, '/full/1800,/');
  }

  return thumbUrl;
}

function extractMeta(doc: Document, names: string[]): string {
  for (const name of names) {
    const el =
      doc.querySelector(`meta[name="${name}"]`) ||
      doc.querySelector(`meta[property="${name}"]`) ||
      doc.querySelector(`meta[name="${name.toLowerCase()}"]`);
    const content = el?.getAttribute('content');
    if (content && content.trim()) {
      return content.trim();
    }
  }
  return '';
}

function extractAuthors(doc: Document): string[] {
  const metas = Array.from(
    doc.querySelectorAll('meta[name="dc.creator"], meta[name="citation_author"], meta[name="author"]')
  );
  const names = metas
    .map((m) => cleanText(m.getAttribute('content')))
    .filter(Boolean);
  if (names.length > 0) return Array.from(new Set(names)).slice(0, 15);

  const authorEls = Array.from(
    doc.querySelectorAll(
      '[data-test="author-name"], .c-article-author-list__item a, .author-group .author, .contributors .name'
    )
  );
  return Array.from(new Set(authorEls.map((e) => cleanText(e.textContent)).filter(Boolean))).slice(0, 15);
}

function extractFigureNumberAndLabel(text: string, fallbackIndex: number): { number: string; label: string } {
  const match = text.match(/\b(?:Extended\s+Data\s+|Supplementary\s+)?Fig(?:ure)?\.?\s*(\d+[A-Za-z]?|\b[IVX]+\b)/i);
  if (match) {
    const isExt = /Extended\s+Data/i.test(match[0]);
    const isSupp = /Supplementary/i.test(match[0]);
    const num = match[1];
    const prefix = isExt ? 'Extended Data Fig.' : isSupp ? 'Supp. Fig.' : 'Fig.';
    return { number: isExt ? `ED${num}` : isSupp ? `S${num}` : num, label: `${prefix} ${num}` };
  }
  const n = String(fallbackIndex + 1);
  return { number: n, label: `Fig. ${n}` };
}

function findReferencedFiguresInText(text: string, knownFigures: PaperFigure[]): string[] {
  const found = new Set<string>();
  // Match "Fig. 1", "Fig. 1a", "Figs. 1 and 2", "Figure 2A-C", "Extended Data Fig. 1"
  const regex = /\b(Extended\s+Data\s+|Supplementary\s+)?Fig(?:ure)?s?\.?\s*(\d+)(?:[a-zA-Z,\s–-]*)/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const prefixRaw = m[1] || '';
    const num = m[2];
    const targetNum = /Extended/i.test(prefixRaw)
      ? `ED${num}`
      : /Supplementary/i.test(prefixRaw)
        ? `S${num}`
        : num;
    const matchedFig = knownFigures.find((f) => f.number === targetNum);
    if (matchedFig) {
      found.add(matchedFig.label);
    } else if (!prefixRaw) {
      found.add(`Fig. ${num}`);
    }
  }
  return Array.from(found);
}

function extractFigures(doc: Document, pageUrl: string): PaperFigure[] {
  const figureCandidates = Array.from(
    doc.querySelectorAll(
      'article figure, main figure, section figure, .c-article-body figure, #body figure, figure, div.fig, div.figure'
    )
  );

  const seenImgs = new Set<string>();
  const figures: PaperFigure[] = [];

  for (const figEl of figureCandidates) {
    // Skip nested figure items or tiny icons/logos
    if (figEl.parentElement?.closest('figure')) continue;
    if (figEl.closest('nav, header, footer, aside.c-article-recommendations')) continue;

    const imgEl =
      figEl.querySelector('picture img, img.c-article-section__figure-image, img') as HTMLImageElement | null;
    if (!imgEl) continue;

    const rawSrc =
      imgEl.getAttribute('src') ||
      imgEl.getAttribute('data-src') ||
      imgEl.getAttribute('data-lazy-src') ||
      imgEl.querySelector('source')?.getAttribute('srcset')?.split(/\s+/)[0] ||
      '';
    const thumbUrl = toAbsoluteUrl(rawSrc, pageUrl);
    if (!thumbUrl) continue;
    if (/logo|avatar|icon|orcid|badge|button|pixel/i.test(thumbUrl)) continue;
    if (seenImgs.has(thumbUrl)) continue;
    seenImgs.add(thumbUrl);

    const captionHeadingEl = figEl.querySelector(
      'figcaption, .c-article-section__figure-caption, .fig-label, .figure-caption-title, .caption-title'
    );
    const bottomDescEl = figEl.querySelector(
      '.c-article-section__figure-description, [data-test="bottom-caption"], .figure-caption, .fig-caption, .caption'
    );

    const headingText = cleanText(captionHeadingEl?.textContent) || cleanText(imgEl.getAttribute('alt'));
    const descText = cleanText(bottomDescEl?.textContent);

    let fullCaption = '';
    if (headingText && descText && !descText.includes(headingText)) {
      fullCaption = `${headingText}\n${descText}`;
    } else {
      fullCaption = descText || headingText || cleanText(figEl.textContent);
    }

    if (fullCaption.length < 8 && !figEl.id) continue;

    const { number, label } = extractFigureNumberAndLabel(
      headingText || figEl.id || fullCaption,
      figures.length
    );

    const figId = figEl.id || captionHeadingEl?.querySelector('[id]')?.id || `pm-fig-${figures.length + 1}`;
    figEl.setAttribute('data-paper-mentor-fid', figId);

    const highResUrl = upgradeToHighResUrl(thumbUrl, figEl, pageUrl);

    figures.push({
      id: figId,
      label,
      number,
      title: headingText || label,
      caption: fullCaption.slice(0, 6000),
      thumbUrl,
      highResUrl,
      referencingParagraphIds: [],
    });
  }

  return figures;
}

function extractStructuredParagraphs(doc: Document, figures: PaperFigure[]): PaperParagraph[] {
  const paragraphs: PaperParagraph[] = [];
  const seenElements = new Set<Element>();

  const pushParagraph = (
    pEl: Element,
    sectionTitle: string,
    subHeading?: string
  ) => {
    if (seenElements.has(pEl)) return;
    if (
      pEl.closest(
        'figure, .figure, .fig, figcaption, table, nav, header, footer, aside, .c-article-references, .references, .acknowledgements, [data-paper-mentor-injected]'
      )
    ) {
      return;
    }
    const text = cleanText(pEl.textContent);
    // Filter out short boilerplate lines or copyright notices
    if (text.length < 45) return;
    if (/^(©|Copyright\s|All rights reserved|Received\s+\d|Accepted\s+\d|Published\s+online)/i.test(text)) {
      return;
    }

    seenElements.add(pEl);
    const id = `pm-p-${paragraphs.length + 1}`;
    pEl.setAttribute('data-paper-mentor-pid', id);

    const referencedFigures = findReferencedFiguresInText(text, figures);
    const category = classifySection(sectionTitle);

    const para: PaperParagraph = {
      id,
      index: paragraphs.length + 1,
      sectionTitle,
      sectionCategory: category,
      subHeading,
      text,
      referencedFigures,
    };
    paragraphs.push(para);

    // Back-link paragraph to figures it references
    for (const refLabel of referencedFigures) {
      const fig = figures.find((f) => f.label === refLabel);
      if (fig && !fig.referencingParagraphIds.includes(id)) {
        fig.referencingParagraphIds.push(id);
      }
    }
  };

  // Strategy A: Nature / SpringerNature / BMC sections with section[data-title]
  const natureSections = Array.from(doc.querySelectorAll('section[data-title]'));
  if (natureSections.length >= 2) {
    for (const sec of natureSections) {
      const secTitle = cleanText(sec.getAttribute('data-title')) || 'Section';
      if (isIgnoredSection(secTitle)) continue;

      let currentSub = '';
      const nodes = Array.from(sec.querySelectorAll('h2, h3, h4, p'));
      for (const node of nodes) {
        const tag = node.tagName.toLowerCase();
        if (tag === 'h2' || tag === 'h3' || tag === 'h4') {
          const hText = cleanText(node.textContent);
          if (hText && hText.toLowerCase() !== secTitle.toLowerCase()) {
            currentSub = hText;
          }
        } else if (tag === 'p') {
          pushParagraph(node, secTitle, currentSub || undefined);
        }
      }
    }
    if (paragraphs.length >= 3) return paragraphs;
  }

  // Strategy B: Explicit academic `<section>` elements (Cell, ScienceDirect, PMC, PNAS, EMBO, eLife, arXiv HTML)
  const genericSections = Array.from(
    doc.querySelectorAll(
      'article section, main section, #body section, .article-body section, section.ltx_section, div.tsec, div.section'
    )
  ).filter((sec) => !sec.parentElement?.closest('section.ltx_subsection'));

  if (genericSections.length >= 2) {
    for (const sec of genericSections) {
      // Skip parent wrapper sections that contain top-level child sections with headings
      const directHeading = sec.querySelector(':scope > h1, :scope > h2, :scope > h3, :scope > header h2, :scope > .section-title');
      const secTitle =
        cleanText(directHeading?.textContent) ||
        cleanText(sec.getAttribute('aria-label')) ||
        cleanText(sec.getAttribute('data-title')) ||
        'Main Text';
      if (isIgnoredSection(secTitle)) continue;

      let currentSub = '';
      const children = Array.from(sec.querySelectorAll('h2, h3, h4, p, div.ltx_para p, .section-paragraph'));
      for (const node of children) {
        // Avoid double-processing nested sections that are also in genericSections
        if (node.closest('section, div.tsec, div.section') !== sec && genericSections.includes(node.closest('section, div.tsec, div.section') as Element)) {
          continue;
        }
        const tag = node.tagName.toLowerCase();
        if (tag === 'h2' || tag === 'h3' || tag === 'h4') {
          const hText = cleanText(node.textContent);
          if (hText && hText !== secTitle) currentSub = hText;
        } else {
          pushParagraph(node, secTitle, currentSub || undefined);
        }
      }
    }
    if (paragraphs.length >= 3) return paragraphs;
  }

  // Strategy C: Universal heading-walk fallback across `<article>` / `<main>` / `<body>`
  const root =
    doc.querySelector('article, [role="main"], main, .article-content, .c-article-body, #content') ||
    doc.body;

  let currentSection = 'Overview';
  let currentSub = '';
  let ignoreCurrent = false;

  const streamNodes = Array.from(root.querySelectorAll('h1, h2, h3, h4, p'));
  for (const node of streamNodes) {
    const tag = node.tagName.toLowerCase();
    if (tag === 'h1' || tag === 'h2') {
      const h = cleanText(node.textContent);
      if (h && h.length < 140) {
        currentSection = h;
        currentSub = '';
        ignoreCurrent = isIgnoredSection(h);
      }
    } else if (tag === 'h3' || tag === 'h4') {
      const h = cleanText(node.textContent);
      if (h && h.length < 140) {
        currentSub = h;
      }
    } else if (tag === 'p' && !ignoreCurrent) {
      pushParagraph(node, currentSection, currentSub || undefined);
    }
  }

  return paragraphs;
}

export function extractPaperFromDocument(doc: Document, pageUrl: string): ExtractedPaper {
  let hostname = '';
  try {
    hostname = new URL(pageUrl).hostname;
  } catch {
    hostname = 'unknown';
  }

  const rawDoi = extractMeta(doc, [
    'citation_doi',
    'prism.doi',
    'DOI',
    'dc.identifier',
    'DC.Identifier',
  ]).replace(/^doi:\s*/i, '').replace(/^https?:\/\/doi\.org\//i, '');

  const title =
    cleanText(
      doc.querySelector(
        'h1.c-article-title, h1.article-header__title, h1.content-header__title, h1#page-title, h1.ltx_title_document, article h1, main h1'
      )?.textContent
    ) ||
    extractMeta(doc, ['citation_title', 'dc.title', 'og:title']) ||
    cleanText(doc.title);

  const journal =
    extractMeta(doc, ['citation_journal_title', 'prism.publicationName', 'dc.source']) ||
    detectPublisher(hostname);

  const publishedDate = extractMeta(doc, [
    'citation_publication_date',
    'citation_online_date',
    'prism.publicationDate',
    'dc.date',
  ]);

  const authors = extractAuthors(doc);
  const figures = extractFigures(doc, pageUrl);
  const paragraphs = extractStructuredParagraphs(doc, figures);

  const abstractParas = paragraphs.filter((p) => p.sectionCategory === 'abstract');
  const abstractText =
    abstractParas.map((p) => p.text).join('\n\n') ||
    extractMeta(doc, ['dc.description', 'citation_abstract', 'description', 'og:description']) ||
    (paragraphs[0]?.text ?? '');

  const normalizedUrl = pageUrl.split('#')[0].split('?')[0];
  const cacheKey = rawDoi ? `doi:${rawDoi.toLowerCase()}` : `url:${normalizedUrl}`;

  return {
    cacheKey,
    url: pageUrl,
    hostname,
    publisher: detectPublisher(hostname),
    journal,
    title,
    doi: rawDoi,
    authors,
    publishedDate,
    abstractText,
    paragraphs,
    figures,
    extractedAt: Date.now(),
  };
}
