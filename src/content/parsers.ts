import {
  AttachmentCategory,
  CorrespondingAuthorInfo,
  DatabaseAccession,
  ExtractedPaper,
  PaperAttachment,
  PaperFigure,
  PaperParagraph,
  PaperReference,
} from '../types/paper';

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
  if (h.includes('agupubs.onlinelibrary.wiley.com')) return 'AGU (Wiley)';
  if (h.includes('wiley.com')) return 'Wiley Online Library';
  if (h.includes('biorxiv.org')) return 'bioRxiv';
  if (h.includes('medrxiv.org')) return 'medRxiv';
  if (h.includes('elifesciences.org')) return 'eLife';
  if (h.includes('arxiv.org') || h.includes('ar5iv')) return 'arXiv';
  if (h.includes('mdpi.com')) return 'MDPI';
  if (h.includes('frontiersin.org')) return 'Frontiers';
  if (h.includes('oup.com')) return 'Oxford Academic';
  // Chemistry & Materials
  if (h.includes('pubs.acs.org')) return 'ACS Publications';
  if (h.includes('pubs.rsc.org')) return 'Royal Society of Chemistry';
  // Clinical Medicine
  if (h.includes('nejm.org')) return 'NEJM';
  if (h.includes('thelancet.com')) return 'The Lancet';
  if (h.includes('jamanetwork.com')) return 'JAMA Network';
  if (h.includes('bmj.com')) return 'BMJ';
  if (h.includes('acpjournals.org')) return 'Annals of Internal Medicine';
  // Physics, Optics & Earth
  if (h.includes('journals.aps.org')) return 'APS Physics';
  if (h.includes('pubs.aip.org')) return 'AIP Publishing';
  if (h.includes('iopscience.iop.org')) return 'IOPscience';
  if (h.includes('opg.optica.org')) return 'Optica Publishing';
  // Computer Science & Engineering
  if (h.includes('ieeexplore.ieee.org')) return 'IEEE Xplore';
  if (h.includes('dl.acm.org')) return 'ACM Digital Library';
  if (h.includes('openreview.net')) return 'OpenReview';
  if (h.includes('aclanthology.org')) return 'ACL Anthology';
  // Additional Life Sciences, Multidisciplinary & CN
  if (h.includes('journals.plos.org') || h.includes('plos.org')) return 'PLOS';
  if (h.includes('annualreviews.org')) return 'Annual Reviews';
  if (h.includes('tandfonline.com')) return 'Taylor & Francis';
  if (h.includes('journals.sagepub.com') || h.includes('sagepub.com')) return 'SAGE Journals';
  if (h.includes('cambridge.org')) return 'Cambridge Core';
  if (h.includes('jbc.org')) return 'JBC (ASBMB)';
  if (h.includes('cshlp.org')) return 'Cold Spring Harbor';
  if (h.includes('rupress.org')) return 'Rockefeller University Press';
  if (h.includes('journals.biologists.com')) return 'Company of Biologists';
  if (h.includes('ashpublications.org')) return 'ASH / Blood';
  if (h.includes('sciengine.com')) return 'SciEngine (Science China)';
  if (h.includes('cnki.net')) return 'CNKI';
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
    let rawParaText = pEl.textContent || '';
    if (pEl.querySelector('[data-paper-mentor-injected]')) {
      const clone = pEl.cloneNode(true) as Element;
      clone.querySelectorAll('[data-paper-mentor-injected]').forEach((el) => el.remove());
      rawParaText = clone.textContent || '';
    }
    const text = cleanText(rawParaText);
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

function detectFileType(url: string, textHint: string): PaperAttachment['fileType'] {
  const target = (url.split('?')[0] + ' ' + textHint).toLowerCase();
  if (/\.pdf(\b|$)|download\s+pdf/.test(target)) return 'pdf';
  if (/\.xlsx?(\b|$)|download\s+xlsx?/.test(target)) return 'xlsx';
  if (/\.(csv|tsv)(\b|$)/.test(target)) return 'csv';
  if (/\.docx?(\b|$)/.test(target)) return 'docx';
  if (/\.zip(\b|$)/.test(target)) return 'zip';
  if (/\.(mp4|mov|avi|webm)(\b|$)|download\s+mp4/.test(target)) return 'video';
  return 'external';
}

function classifyAttachmentCategory(
  sectionName: string,
  title: string,
  url: string,
  fileType: PaperAttachment['fileType']
): AttachmentCategory {
  const combined = `${sectionName} ${title} ${url}`.toLowerCase();
  if (/peer[\s_-]?review|reviewer|decision[\s_-]?letter|author[\s_-]?response|transparent/.test(combined)) {
    return 'peer_review';
  }
  if (/reporting[\s_-]?summary|mdar|checklist/.test(combined)) {
    return 'reporting_summary';
  }
  if (
    /source[\s_-]?data|raw[\s_-]?data/.test(combined) ||
    fileType === 'xlsx' ||
    fileType === 'csv'
  ) {
    return 'source_data';
  }
  if (fileType === 'video' || /\bmovie\b|\bvideo\b/.test(combined)) {
    return 'media';
  }
  if (/(github\.com|gitlab\.com|zenodo\.org|figshare\.com|dryad)/.test(url.toLowerCase())) {
    return 'code_data_repo';
  }
  return 'supplementary';
}

function cleanAttachmentTitle(raw: string, fallback: string): string {
  let t = cleanText(raw)
    .replace(/\(\s*(?:download|view)\s+(?:pdf|xlsx?|csv|mp4|zip|docx?|file)[^)]*\)/gi, '')
    .replace(/\s*\b(?:download|open)\s+(?:pdf|xlsx?|csv|mp4|zip)\b\s*$/i, '')
    .trim();
  if (!t || /^(download|pdf|file|link|here|click here)$/i.test(t)) {
    t = cleanText(fallback) || t || 'Supplementary File';
  }
  return t.slice(0, 140);
}

function isMainArticlePdfLink(href: string, pageUrl: string): boolean {
  const cleanHref = href.split('?')[0].split('#')[0].replace(/\/+$/, '');
  const cleanPage = pageUrl.split('?')[0].split('#')[0].replace(/\/+$/, '');
  if (!cleanHref.toLowerCase().endsWith('.pdf')) return false;
  if (cleanHref === `${cleanPage}.pdf` || cleanHref.includes(`${cleanPage}.pdf`)) return true;
  if (/\/articles\/[^/]+\.pdf$/i.test(cleanHref) && !/MOESM|supp/i.test(cleanHref)) return true;
  if (/\/doi\/pdf\//i.test(cleanHref) && !/suppl/i.test(cleanHref)) return true;
  return false;
}

function extractSectionTextByTitle(doc: Document, titleRegex: RegExp): string {
  const parts: string[] = [];
  const sections = Array.from(doc.querySelectorAll('section[data-title], article section, main section'));
  for (const sec of sections) {
    const dt = cleanText(sec.getAttribute('data-title'));
    const h = cleanText(sec.querySelector(':scope > h2, :scope > h3, .c-article-section__title')?.textContent);
    const label = dt || h;
    if (label && titleRegex.test(label)) {
      const ps = Array.from(sec.querySelectorAll('p'))
        .map((p) => cleanText(p.textContent))
        .filter((t) => t.length > 5);
      if (ps.length > 0) {
        parts.push(ps.join('\n'));
      }
    }
  }
  return Array.from(new Set(parts)).join('\n\n');
}

function extractAccessions(
  doc: Document,
  dataText: string,
  codeText: string,
  pageUrl: string
): DatabaseAccession[] {
  const map = new Map<string, DatabaseAccession>();
  const addAcc = (database: string, accession: string, url: string, context?: string) => {
    const key = `${database}:${accession.toUpperCase()}`;
    if (!map.has(key)) {
      map.set(key, { database, accession, url, context });
    }
  };

  const combinedText = `${dataText}\n${codeText}`;
  let m: RegExpExecArray | null;

  // EMPIAR
  const empiarRe = /\b(EMPIAR-\d{4,})\b/gi;
  while ((m = empiarRe.exec(combinedText)) !== null) {
    const id = m[1].toUpperCase();
    addAcc('EMPIAR', id, `https://www.ebi.ac.uk/empiar/${id}/`);
  }

  // EMDB
  const emdbRe = /\b(EMD-\d{4,})\b/gi;
  while ((m = emdbRe.exec(combinedText)) !== null) {
    const id = m[1].toUpperCase();
    addAcc('EMDB', id, `https://www.ebi.ac.uk/emdb/${id}`);
  }

  // PDB explicit mentions ("PDB: 9mi8", "PDB ID 4DQY")
  const pdbTextRe = /\bPDB(?:\s+IDs?|\s+codes?|\s*[:#])?\s*([1-9][A-Za-z0-9]{3})\b/gi;
  while ((m = pdbTextRe.exec(combinedText)) !== null) {
    const id = m[1].toUpperCase();
    addAcc('PDB', id, `https://www.rcsb.org/structure/${id}`);
  }

  // PDB doi links (doi.org/10.2210/pdb4DQY/pdb)
  const anchors = Array.from(doc.querySelectorAll('a[href]'));
  for (const a of anchors) {
    const href = toAbsoluteUrl(a.getAttribute('href'), pageUrl);
    if (!href) continue;

    const pdbLink = href.match(/doi\.org\/10\.2210\/pdb([A-Za-z0-9]{4})\/pdb/i) || href.match(/rcsb\.org\/structure\/([A-Za-z0-9]{4})/i);
    if (pdbLink) {
      const id = pdbLink[1].toUpperCase();
      addAcc('PDB', id, `https://www.rcsb.org/structure/${id}`, cleanText(a.textContent));
      continue;
    }

    if (/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/i.test(href) && !/nature|springer|elsevier|wiley/i.test(href)) {
      const repoMatch = href.match(/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/i);
      if (repoMatch) {
        addAcc('GitHub', repoMatch[1].replace(/\.git$/, ''), href);
      }
      continue;
    }

    if (/zenodo\.org\/records?\/\d+/i.test(href)) {
      const zMatch = href.match(/records?\/(\d+)/i);
      if (zMatch) addAcc('Zenodo', `zenodo.${zMatch[1]}`, href);
    }
  }

  // GEO, BioProject, ProteomeXchange
  const geoRe = /\b(GSE\d{4,}|GSM\d{4,})\b/g;
  while ((m = geoRe.exec(combinedText)) !== null) {
    addAcc('NCBI GEO', m[1], `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${m[1]}`);
  }

  const bpRe = /\b(PRJNA\d+|PRJEB\d+|PRJDB\d+)\b/g;
  while ((m = bpRe.exec(combinedText)) !== null) {
    addAcc('BioProject', m[1], `https://www.ncbi.nlm.nih.gov/bioproject/${m[1]}`);
  }

  const pxRe = /\b(PXD\d{5,})\b/g;
  while ((m = pxRe.exec(combinedText)) !== null) {
    addAcc('ProteomeXchange', m[1], `https://proteomecentral.proteomexchange.org/cgi/GetDataset?ID=${m[1]}`);
  }

  return Array.from(map.values());
}

export function extractAttachmentsAndDataSections(doc: Document, pageUrl: string): {
  attachments: PaperAttachment[];
  accessions: DatabaseAccession[];
  dataAvailabilityText: string;
  codeAvailabilityText: string;
  peerReviewHtmlText: string;
} {
  const dataAvailabilityText = extractSectionTextByTitle(
    doc,
    /^(data\s+availability|data\s+and\s+code\s+availability|availability\s+of\s+data)/i
  );
  const codeAvailabilityText = extractSectionTextByTitle(doc, /^code\s+availability/i);
  const peerReviewHtmlText = extractSectionTextByTitle(
    doc,
    /^(peer\s+review(\s+information)?|decision\s+letter|author\s+response)/i
  );

  const seenUrls = new Set<string>();
  const attachments: PaperAttachment[] = [];

  const registerAnchor = (a: Element, sectionLabel: string) => {
    const rawHref = a.getAttribute('href');
    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) return;
    const absUrl = toAbsoluteUrl(rawHref, pageUrl);
    if (!absUrl || seenUrls.has(absUrl)) return;
    // Skip in-page anchor links like /articles/...#MOESM1 that just jump down the same page
    if (absUrl.split('#')[0].split('?')[0] === pageUrl.split('#')[0].split('?')[0]) return;
    if (isMainArticlePdfLink(absUrl, pageUrl)) return;

    const linkText = cleanText(a.textContent);
    const trackLabel = cleanText(a.getAttribute('data-track-label'));
    const fileType = detectFileType(absUrl, `${linkText} ${trackLabel}`);

    const looksLikeAttachmentUrl =
      /(MOESM\d+|\/esm\/|mmc\d+\.|suppl|peer[-_ ]?review|source[-_ ]?data|reporting[-_ ]?summary|static-content\.springer)/i.test(
        absUrl
      ) ||
      ['pdf', 'xlsx', 'csv', 'docx', 'zip', 'video'].includes(fileType);

    if (!looksLikeAttachmentUrl && !/(github\.com|zenodo\.org|figshare\.com)/i.test(absUrl)) {
      return;
    }
    if (fileType === 'external' && !/(MOESM|suppl|peer[-_ ]?review|source[-_ ]?data|zenodo|figshare|github)/i.test(absUrl)) {
      return;
    }

    seenUrls.add(absUrl);

    const parentItem = a.closest('[data-test="supp-item"], .c-article-supplementary__item, li, tr, div');
    const fallbackHeading =
      cleanText(parentItem?.querySelector('h3, h4, .caption, strong')?.textContent) ||
      trackLabel ||
      sectionLabel;

    const title = cleanAttachmentTitle(linkText, fallbackHeading);
    const category = classifyAttachmentCategory(sectionLabel, title, absUrl, fileType);
    const parseSupported = fileType === 'pdf' || fileType === 'xlsx' || fileType === 'csv';

    attachments.push({
      id: `att-${attachments.length + 1}`,
      category,
      title,
      url: absUrl,
      fileType,
      description: sectionLabel || undefined,
      parseSupported,
    });
  };

  // Pass 1: Explicit supplementary / source data / peer review sections
  const explicitContainers = Array.from(
    doc.querySelectorAll(
      'section[data-title*="Supplementary" i], section[data-title*="Source data" i], section[data-title*="Peer review" i], [data-test="supplementary-info"], .c-article-supplementary__item, .Appendices, .supplementary-material, .supporting-information, #supplementary-materials, #peer-review-section'
    )
  );
  for (const container of explicitContainers) {
    const secEl = container.closest('section[data-title]');
    const sectionLabel =
      cleanText(secEl?.getAttribute('data-title')) ||
      cleanText(container.querySelector('h2, h3')?.textContent) ||
      'Supplementary';
    const links = Array.from(container.querySelectorAll('a[href]'));
    for (const a of links) {
      registerAnchor(a, sectionLabel);
    }
  }

  // Pass 2: Full article scan for MOESM / mmc / xlsx / peer-review / supplementary links missed by containers
  const articleLinks = Array.from(doc.querySelectorAll('article a[href], main a[href]'));
  for (const a of articleLinks) {
    const href = a.getAttribute('href') || '';
    if (
      /(MOESM\d+|\/esm\/|mmc\d+\.|peer[-_ ]?review|source[-_ ]?data|\.(xlsx?|csv|tsv|mp4|mov|zip)(\?|$))/i.test(
        href
      ) ||
      a.hasAttribute('data-supp-info-link') ||
      a.getAttribute('data-test') === 'supp-info-link'
    ) {
      const secEl = a.closest('section');
      const secLabel =
        cleanText(secEl?.getAttribute('data-title')) ||
        cleanText(secEl?.querySelector('h2, h3')?.textContent) ||
        'Article Resource';
      registerAnchor(a, secLabel);
    }
  }

  // Sort by科研高价值优先: Peer Review -> Source Data -> Reporting Summary -> Supplementary -> Media -> Code/Repo
  const priorityOrder: Record<AttachmentCategory, number> = {
    peer_review: 1,
    source_data: 2,
    reporting_summary: 3,
    supplementary: 4,
    media: 5,
    code_data_repo: 6,
  };
  attachments.sort((a, b) => priorityOrder[a.category] - priorityOrder[b.category]);

  const accessions = extractAccessions(doc, dataAvailabilityText, codeAvailabilityText, pageUrl);

  return {
    attachments,
    accessions,
    dataAvailabilityText,
    codeAvailabilityText,
    peerReviewHtmlText,
  };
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
  const extra = extractAttachmentsAndDataSections(doc, pageUrl);

  const abstractParas = paragraphs.filter((p) => p.sectionCategory === 'abstract');
  const abstractText =
    abstractParas.map((p) => p.text).join('\n\n') ||
    extractMeta(doc, ['dc.description', 'citation_abstract', 'description', 'og:description']) ||
    (paragraphs[0]?.text ?? '');

  const normalizedUrl = pageUrl.split('#')[0].split('?')[0];
  const cacheKey = rawDoi ? `doi:${rawDoi.toLowerCase()}` : `url:${normalizedUrl}`;

  const references = extractReferencesFromDocument(doc, pageUrl, paragraphs);
  const correspondingAuthors = extractCorrespondingAuthors(doc, authors);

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
    attachments: extra.attachments,
    accessions: extra.accessions,
    dataAvailabilityText: extra.dataAvailabilityText,
    codeAvailabilityText: extra.codeAvailabilityText,
    peerReviewHtmlText: extra.peerReviewHtmlText,
    references,
    correspondingAuthors,
    extractedAt: Date.now(),
  };
}

export function extractCorrespondingAuthors(
  doc: Document,
  allAuthors: string[] = []
): CorrespondingAuthorInfo[] {
  const results: CorrespondingAuthorInfo[] = [];
  const seen = new Set<string>();

  const pushAuthor = (info: CorrespondingAuthorInfo) => {
    const cleanName = cleanText(info.name || '').replace(/[\d*†‡§¶]+$/g, '').trim();
    if (!cleanName || cleanName.length < 2) return;
    const key = cleanName.toLowerCase();
    if (seen.has(key)) {
      const existing = results.find((r) => r.name.toLowerCase() === key);
      if (existing) {
        if (!existing.email && info.email) existing.email = info.email;
        if (!existing.orcid && info.orcid) existing.orcid = info.orcid;
        if (!existing.affiliation && info.affiliation) existing.affiliation = info.affiliation;
      }
      return;
    }
    seen.add(key);
    results.push({ ...info, name: cleanName });
  };

  // 1. Nature / Springer corresponding author links & ORCID inside author list
  const correspEls = Array.from(
    doc.querySelectorAll(
      '[id^="corresp-"], .c-article-author-correspondence, .corresp, #correspondence, [data-test="correspondence-info"]'
    )
  );
  for (const el of correspEls) {
    const text = cleanText(el.textContent || '');
    const emailMatch = text.match(/([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/);
    const mailtoHref = el.querySelector('a[href^="mailto:"]')?.getAttribute('href') || '';
    const email = mailtoHref ? mailtoHref.replace(/^mailto:/i, '').split('?')[0].trim() : emailMatch?.[1];
    const orcidHref = el.querySelector('a[href*="orcid.org"]')?.getAttribute('href') || '';
    const orcid = orcidHref.match(/\d{4}-\d{4}-\d{4}-\d{3}[\dX]/i)?.[0];

    const nameMatch = text.match(/Correspondence(?:\s+and\s+requests\s+for\s+materials)?\s+(?:should\s+be\s+addressed\s+to|to)\s+([^.,;]+?)(?:\s*\(|\s*\.|$)/i);
    if (nameMatch?.[1]) {
      pushAuthor({ name: nameMatch[1], email, orcid });
    } else {
      const anchorNames = Array.from(el.querySelectorAll('a[data-test="author-name"], a[href*="#auth-"]'))
        .map((a) => cleanText(a.textContent || ''))
        .filter(Boolean);
      for (const n of anchorNames) {
        pushAuthor({ name: n, email, orcid });
      }
    }
  }

  // 2. Author list items carrying mail icon / correspondence marker / ORCID
  const authorItems = Array.from(
    doc.querySelectorAll(
      '.c-article-author-list__item, .author-group .author, .contributors .name, [data-test="author-item"]'
    )
  );
  for (const item of authorItems) {
    const hasCorrMarker = Boolean(
      item.querySelector(
        'a[id^="corresp-"], a[href^="#corresp-"], a[href^="mailto:"], [title*="corresponding" i], svg[aria-label*="correspond" i], .c-article-author-list__svg-corresp'
      )
    );
    if (!hasCorrMarker) continue;
    const nameEl = item.querySelector('a[data-test="author-name"], a, span');
    const name = cleanText(nameEl?.textContent || '');
    const orcidHref = item.querySelector('a[href*="orcid.org"]')?.getAttribute('href') || '';
    const orcid = orcidHref.match(/\d{4}-\d{4}-\d{4}-\d{3}[\dX]/i)?.[0];
    const mailHref = item.querySelector('a[href^="mailto:"]')?.getAttribute('href') || '';
    const email = mailHref ? mailHref.replace(/^mailto:/i, '').split('?')[0].trim() : undefined;
    if (name) pushAuthor({ name, email, orcid });
  }

  // 3. Fallback: if no explicit corresponding tag found in DOM, pick last author (standard biology senior author convention)
  if (results.length === 0 && allAuthors.length > 0) {
    pushAuthor({ name: allAuthors[allAuthors.length - 1] });
  }

  return results.slice(0, 4);
}

function cleanRefNoise(raw: string): string {
  return raw
    .replace(/\b(Article|CAS|PubMed|PubMed Central|Google Scholar|ADS|CrossRef|Web of Science)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function collectIntroCitedIndices(
  doc: Document,
  paragraphs?: PaperParagraph[],
): { citedHashes: Set<string>; citedNums: Set<number> } {
  const citedHashes = new Set<string>();
  const citedNums = new Set<number>();

  // 1) Collect hash links from Introduction / pre-Results sections in DOM
  const introContainers: Element[] = [];
  const sections = Array.from(doc.querySelectorAll('section, div[id*="sec" i], div.section'));
  for (const sec of sections) {
    const label = cleanText(
      sec.getAttribute('data-title') ||
        sec.querySelector('h1, h2, h3')?.textContent ||
        '',
    ).toLowerCase();
    if (/^(results?|methods?|materials and methods?|experimental|discussion|acknowledg|references?|data availability)/i.test(label)) {
      if (introContainers.length > 0) break;
      continue;
    }
    if (/(intro|introduction|background|main|overview)/i.test(label)) {
      introContainers.push(sec);
    }
  }

  const scanRootElements: Element[] =
    introContainers.length > 0
      ? introContainers
      : Array.from(doc.querySelectorAll('article p, main p, .c-article-body p')).slice(0, 12);

  for (const el of scanRootElements) {
    const links = Array.from(el.querySelectorAll('a[href*="#"]'));
    for (const a of links) {
      const href = a.getAttribute('href') || '';
      const hashIdx = href.indexOf('#');
      if (hashIdx >= 0) {
        const frag = href.slice(hashIdx + 1).trim();
        if (/^(ref|cr|bib|b|cit|r)\w*/i.test(frag) || /\d+$/.test(frag)) {
          citedHashes.add(frag.toLowerCase());
          const mNum = frag.match(/(\d+)$/);
          if (mNum) {
            const n = Number(mNum[1]);
            if (n >= 1 && n <= 200) citedNums.add(n);
          }
        }
      }
      const anchorText = cleanText(a.textContent || '');
      const rangeMatch = anchorText.match(/^(\d{1,3})\s*[–-]\s*(\d{1,3})$/);
      if (rangeMatch) {
        const start = Number(rangeMatch[1]);
        const end = Number(rangeMatch[2]);
        if (end >= start && end - start <= 15) {
          for (let k = start; k <= end; k++) citedNums.add(k);
        }
      } else if (/^\d{1,3}$/.test(anchorText)) {
        const n = Number(anchorText);
        if (n >= 1 && n <= 200) citedNums.add(n);
      }
    }

    const sups = Array.from(el.querySelectorAll('sup'));
    for (const sup of sups) {
      const txt = cleanText(sup.textContent || '');
      for (const part of txt.split(/[,;]/)) {
        const r = part.trim().match(/^(\d{1,3})\s*[–-]\s*(\d{1,3})$/);
        if (r) {
          const s = Number(r[1]);
          const e = Number(r[2]);
          if (e >= s && e - s <= 15) {
            for (let k = s; k <= e; k++) citedNums.add(k);
          }
        } else if (/^\d{1,3}$/.test(part.trim())) {
          const n = Number(part.trim());
          if (n >= 1 && n <= 200) citedNums.add(n);
        }
      }
    }
  }

  // 2) Also scan Intro paragraphs' plain text for bracketed / superscript-style citations
  if (paragraphs && paragraphs.length > 0) {
    const firstResultsIdx = paragraphs.findIndex((p) =>
      /\b(results?|methods?|discussion)\b/i.test(p.sectionTitle),
    );
    const introSlice =
      firstResultsIdx > 0
        ? paragraphs.slice(0, firstResultsIdx)
        : paragraphs.slice(0, Math.min(8, paragraphs.length));

    for (const p of introSlice) {
      if (/\b(methods?|acknowledg|references?|data availability)\b/i.test(p.sectionTitle)) continue;
      // Match [1], [1, 2], [1-3], or Nature-style end-of-sentence numbers like ".1,2" or "al.1–3"
      const bracketMatches = p.text.matchAll(/\[(\d{1,3}(?:\s*[,\-–]\s*\d{1,3})*)\]/g);
      for (const m of bracketMatches) {
        for (const token of m[1].split(',')) {
          const r = token.trim().match(/^(\d{1,3})\s*[–-]\s*(\d{1,3})$/);
          if (r) {
            const s = Number(r[1]);
            const e = Number(r[2]);
            if (e >= s && e - s <= 15) {
              for (let k = s; k <= e; k++) citedNums.add(k);
            }
          } else if (/^\d{1,3}$/.test(token.trim())) {
            const n = Number(token.trim());
            if (n >= 1 && n <= 200) citedNums.add(n);
          }
        }
      }
    }
  }

  return { citedHashes, citedNums };
}

function parseReferenceMetadata(
  li: Element,
  index: number,
  pageUrl: string,
): Omit<PaperReference, 'citedInIntro'> | null {
  const refId =
    li.id ||
    li.querySelector('[id^="ref" i], [id^="CR" i], [id^="bib" i]')?.getAttribute('id') ||
    `ref-${index}`;

  const textNode =
    li.querySelector(
      '.c-article-references__text, .ref-content, .reference-text, .citation, p',
    ) || li;
  const rawWithLinks = cleanText(textNode.textContent || li.textContent || '');
  const rawText = cleanRefNoise(rawWithLinks)
    .replace(/^(?:\[\d+\]|\d+\.)\s*/, '')
    .trim();

  if (rawText.length < 18) return null;

  // Links for DOI / PMID / URL
  let doi = '';
  let pmid = '';
  let url = '';
  const anchors = Array.from(li.querySelectorAll('a[href]'));
  for (const a of anchors) {
    const href = toAbsoluteUrl(a.getAttribute('href'), pageUrl);
    if (!href || href.startsWith('javascript:')) continue;
    const doiMatch = href.match(/doi\.org\/(10\.\d{4,9}\/[^\s?#]+)/i);
    if (doiMatch && !doi) {
      doi = decodeURIComponent(doiMatch[1]).replace(/[.,;)]+$/, '');
    }
    const pmidMatch = href.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d{6,9})/i);
    if (pmidMatch && !pmid) {
      pmid = pmidMatch[1];
    }
    if (!url && /^https?:\/\//i.test(href) && !/scholar\.google/i.test(href)) {
      url = href;
    }
  }

  if (!doi) {
    const textDoi = rawText.match(/\b(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)\b/);
    if (textDoi) doi = textDoi[1].replace(/[.,;)]+$/, '');
  }
  if (!pmid) {
    const textPmid = rawText.match(/\bPMID[:\s]*(\d{6,9})\b/i);
    if (textPmid) pmid = textPmid[1];
  }
  if (!url && doi) {
    url = `https://doi.org/${doi}`;
  } else if (!url && pmid) {
    url = `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`;
  }

  // Year (prefer parenthesized year like (2022))
  const parenYear = rawText.match(/\((19\d{2}|20\d{2})[a-z]?\)/);
  const anyYear = rawText.match(/\b(19\d{2}|20\d{2})\b/);
  const year = (parenYear?.[1] || anyYear?.[1] || '').trim() || undefined;

  // Journal from italic tag or span
  const italicEl = li.querySelector(
    'i, em, .journal, .source, span[data-test="journal-title"]',
  );
  let journal = cleanText(italicEl?.textContent || '')
    .replace(/[.,;:\d\s]+$/, '')
    .trim();
  if (journal.length > 80 || journal.length < 2) journal = '';

  // First author
  const firstComma = rawText.indexOf(',');
  const beforeEtAl = rawText.split(/\s+et\s+al\.?/i)[0];
  let firstAuthor = '';
  if (firstComma > 1 && firstComma < 32) {
    firstAuthor = rawText.slice(0, firstComma).trim();
  } else if (beforeEtAl && beforeEtAl.length < 40) {
    firstAuthor = beforeEtAl.trim();
  }

  // Title heuristic
  let title = '';
  const explicitTitle = li.querySelector('.article-title, .ref-title, cite.title');
  if (explicitTitle) {
    title = cleanText(explicitTitle.textContent || '').replace(/\.$/, '');
  }

  if (!title) {
    // Handle APA/Cell style: Authors (2021). Title. Journal...
    const afterParenYear = rawText.match(/\(\d{4}[a-z]?\)\.\s+([^.?!]{15,240})[.?!]/);
    if (afterParenYear) {
      title = afterParenYear[1].trim();
    }
  }

  if (!title && journal) {
    const jIdx = rawText.indexOf(journal);
    if (jIdx > 20) {
      const beforeJournal = rawText.slice(0, jIdx).replace(/[.,;\s]+$/, '');
      // Remove author prefix before "et al." or first long period boundary after initials
      const etAlIdx = beforeJournal.search(/\bet\s+al\.\s+/i);
      if (etAlIdx >= 0) {
        const afterEtAl = beforeJournal.slice(etAlIdx).replace(/^et\s+al\.\s*/i, '').trim();
        if (afterEtAl.length >= 12) title = afterEtAl.replace(/\.$/, '').trim();
      } else {
        // Split by ". " where left part isn't single uppercase initials like "J."
        const segments = beforeJournal.split(/\.\s+(?=[A-Z0-9"“‘(])/).filter((s) => s.trim().length > 12);
        if (segments.length >= 2) {
          title = segments[segments.length - 1].trim();
        }
      }
    }
  }

  if (!title) {
    const etAlMatch = rawText.match(/\bet\s+al\.\s+([^.?!]{18,240}?)(?:\.|\s{2,}|$)/i);
    if (etAlMatch) {
      title = etAlMatch[1].trim();
    } else {
      const sentences = rawText
        .split(/\.\s+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 18 && s.length <= 240 && !/^[A-Z][a-z]+,\s+[A-Z]\.?$/.test(s));
      title = (sentences[1] || sentences[0] || rawText.slice(0, 140)).trim();
    }
  }

  title = title.replace(/^["“]+|["”.,;]+$/g, '').trim();
  if (!title) title = rawText.slice(0, 120);

  return {
    index,
    refId,
    rawText: rawText.slice(0, 500),
    title,
    firstAuthor: firstAuthor || undefined,
    journal: journal || undefined,
    year,
    doi: doi || undefined,
    pmid: pmid || undefined,
    url: url || undefined,
  };
}

export function extractReferencesFromDocument(
  doc: Document,
  pageUrl: string,
  paragraphs?: PaperParagraph[],
): PaperReference[] {
  const selectors = [
    'section[data-title="References"] ol.c-article-references > li',
    'section[aria-labelledby="Bib1"] ol.c-article-references > li',
    'ol.c-article-references > li',
    '#references .ref-list > li',
    '#references ol > li',
    'section.ref-list li.ref-cit, section.ref-list li',
    'ol.references > li',
    'ul.references > li',
    '#bibliography li',
    'ol.ltx_biblist > li.ltx_bibitem',
    '.reference-list li',
    'li[id^="ref-CR" i]',
    'li[id^="bib" i]',
    '.NLM_citation',
    '.ref-list li',
    '.citations li',
    '#references li',
    '.reference-item',
    '[id^="ref-"]',
    '[data-citation-id]',
  ];

  let refItems: Element[] = [];
  for (const sel of selectors) {
    const found = Array.from(doc.querySelectorAll(sel));
    if (found.length >= 2) {
      refItems = found;
      break;
    }
  }

  if (refItems.length === 0) return [];

  const { citedHashes, citedNums } = collectIntroCitedIndices(doc, paragraphs);
  const results: PaperReference[] = [];
  const seenText = new Set<string>();

  for (let i = 0; i < refItems.length && results.length < 80; i++) {
    const li = refItems[i];
    const index = i + 1;
    const parsed = parseReferenceMetadata(li, index, pageUrl);
    if (!parsed) continue;
    const dedupKey = parsed.rawText.slice(0, 80).toLowerCase();
    if (seenText.has(dedupKey)) continue;
    seenText.add(dedupKey);

    const pId = parsed.refId.toLowerCase();
    const innerRefElId = (
      li.querySelector('[id]')?.getAttribute('id') || ''
    ).toLowerCase();
    const citedInIntro =
      citedHashes.has(pId) ||
      (innerRefElId ? citedHashes.has(innerRefElId) : false) ||
      citedNums.has(index);

    results.push({
      ...parsed,
      citedInIntro,
    });
  }

  return results;
}
