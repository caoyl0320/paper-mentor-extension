"use strict";
(() => {
  // src/content/parsers.ts
  var IGNORED_SECTION_PATTERNS = [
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
    /^publication\s+history$/i
  ];
  function isIgnoredSection(title) {
    const clean = title.trim().replace(/^\d+[\.\s]*/, "");
    return IGNORED_SECTION_PATTERNS.some((re) => re.test(clean));
  }
  function classifySection(title) {
    const t = title.toLowerCase();
    if (/abstract|summary|摘要/.test(t)) return "abstract";
    if (/introduction|background|overview/.test(t)) return "intro";
    if (/result|finding|observation/.test(t)) return "results";
    if (/discussion|conclusion|perspective|implication|limitation/.test(t)) return "discussion";
    if (/method|material|experimental|procedure|protocol|star\s*methods|statistical/.test(t)) {
      return "methods";
    }
    return "other";
  }
  function cleanText(raw) {
    if (!raw) return "";
    return raw.replace(/\s+/g, " ").trim();
  }
  function toAbsoluteUrl(rawUrl, pageUrl) {
    if (!rawUrl) return "";
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.startsWith("data:")) return trimmed;
    try {
      if (trimmed.startsWith("//")) {
        return "https:" + trimmed;
      }
      return new URL(trimmed, pageUrl).href;
    } catch {
      return trimmed;
    }
  }
  function detectPublisher(hostname) {
    const h = hostname.toLowerCase();
    if (h.includes("nature.com")) return "Nature Portfolio";
    if (h.includes("springer.com") || h.includes("biomedcentral.com")) return "Springer Nature";
    if (h.includes("cell.com")) return "Cell Press";
    if (h.includes("sciencedirect.com")) return "ScienceDirect (Elsevier)";
    if (h.includes("pmc.ncbi.nlm.nih.gov") || h.includes("ncbi.nlm.nih.gov")) return "PubMed Central (NIH)";
    if (h.includes("pubmed.ncbi.nlm.nih.gov")) return "PubMed";
    if (h.includes("pnas.org")) return "PNAS";
    if (h.includes("embopress.org")) return "EMBO Press";
    if (h.includes("science.org")) return "Science (AAAS)";
    if (h.includes("wiley.com")) return "Wiley Online Library";
    if (h.includes("biorxiv.org")) return "bioRxiv";
    if (h.includes("medrxiv.org")) return "medRxiv";
    if (h.includes("elifesciences.org")) return "eLife";
    if (h.includes("arxiv.org") || h.includes("ar5iv")) return "arXiv";
    if (h.includes("mdpi.com")) return "MDPI";
    if (h.includes("frontiersin.org")) return "Frontiers";
    if (h.includes("oup.com")) return "Oxford Academic";
    return hostname;
  }
  function upgradeToHighResUrl(thumbUrl, figureEl, pageUrl) {
    const highResAttrSelectors = [
      "img[data-high-res-src]",
      "img[data-lg-src]",
      "img[data-full-src]",
      "img[data-zoom-src]",
      "img[data-original]"
    ];
    for (const sel of highResAttrSelectors) {
      const el = figureEl.querySelector(sel);
      if (el) {
        for (const attr of ["data-high-res-src", "data-lg-src", "data-full-src", "data-zoom-src", "data-original"]) {
          const val = el.getAttribute(attr);
          if (val) return toAbsoluteUrl(val, pageUrl);
        }
      }
    }
    const anchors = Array.from(figureEl.querySelectorAll("a[href]"));
    for (const a of anchors) {
      const href = a.getAttribute("href") || "";
      if (/\.(png|jpe?g|webp)(\?.*)?$/i.test(href) && /(large|_lrg|full|hi-res|high|original|download)/i.test(href + " " + a.className + " " + a.textContent)) {
        return toAbsoluteUrl(href, pageUrl);
      }
    }
    if (!thumbUrl) return "";
    if (thumbUrl.includes("media.springernature.com/")) {
      const upgraded = thumbUrl.replace(/\/(lw\d+|m\d+|w\d+)\//, "/full/").replace(/\?as=webp$/i, "");
      return upgraded;
    }
    if (thumbUrl.includes("els-cdn.com/") && /-gr\d+\.(jpg|gif|png)$/i.test(thumbUrl)) {
      return thumbUrl.replace(/(-gr\d+)\.(jpg|gif|png)$/i, "$1_lrg.jpg");
    }
    if (/\.medium\.(gif|jpg|png)$/i.test(thumbUrl)) {
      return thumbUrl.replace(/\.medium\.(gif|jpg|png)$/i, ".large.jpg");
    }
    if (thumbUrl.includes("ncbi.nlm.nih.gov") && /\.gif$/i.test(thumbUrl)) {
      return thumbUrl.replace(/\.gif$/i, ".jpg");
    }
    if (thumbUrl.includes("iiif.elifesciences.org") && /\/full\/\d+,?\//.test(thumbUrl)) {
      return thumbUrl.replace(/\/full\/\d+,?\//, "/full/1800,/");
    }
    return thumbUrl;
  }
  function extractMeta(doc, names) {
    for (const name of names) {
      const el = doc.querySelector(`meta[name="${name}"]`) || doc.querySelector(`meta[property="${name}"]`) || doc.querySelector(`meta[name="${name.toLowerCase()}"]`);
      const content = el?.getAttribute("content");
      if (content && content.trim()) {
        return content.trim();
      }
    }
    return "";
  }
  function extractAuthors(doc) {
    const metas = Array.from(
      doc.querySelectorAll('meta[name="dc.creator"], meta[name="citation_author"], meta[name="author"]')
    );
    const names = metas.map((m) => cleanText(m.getAttribute("content"))).filter(Boolean);
    if (names.length > 0) return Array.from(new Set(names)).slice(0, 15);
    const authorEls = Array.from(
      doc.querySelectorAll(
        '[data-test="author-name"], .c-article-author-list__item a, .author-group .author, .contributors .name'
      )
    );
    return Array.from(new Set(authorEls.map((e) => cleanText(e.textContent)).filter(Boolean))).slice(0, 15);
  }
  function extractFigureNumberAndLabel(text, fallbackIndex) {
    const match = text.match(/\b(?:Extended\s+Data\s+|Supplementary\s+)?Fig(?:ure)?\.?\s*(\d+[A-Za-z]?|\b[IVX]+\b)/i);
    if (match) {
      const isExt = /Extended\s+Data/i.test(match[0]);
      const isSupp = /Supplementary/i.test(match[0]);
      const num = match[1];
      const prefix = isExt ? "Extended Data Fig." : isSupp ? "Supp. Fig." : "Fig.";
      return { number: isExt ? `ED${num}` : isSupp ? `S${num}` : num, label: `${prefix} ${num}` };
    }
    const n = String(fallbackIndex + 1);
    return { number: n, label: `Fig. ${n}` };
  }
  function findReferencedFiguresInText(text, knownFigures) {
    const found = /* @__PURE__ */ new Set();
    const regex = /\b(Extended\s+Data\s+|Supplementary\s+)?Fig(?:ure)?s?\.?\s*(\d+)(?:[a-zA-Z,\s–-]*)/gi;
    let m;
    while ((m = regex.exec(text)) !== null) {
      const prefixRaw = m[1] || "";
      const num = m[2];
      const targetNum = /Extended/i.test(prefixRaw) ? `ED${num}` : /Supplementary/i.test(prefixRaw) ? `S${num}` : num;
      const matchedFig = knownFigures.find((f) => f.number === targetNum);
      if (matchedFig) {
        found.add(matchedFig.label);
      } else if (!prefixRaw) {
        found.add(`Fig. ${num}`);
      }
    }
    return Array.from(found);
  }
  function extractFigures(doc, pageUrl) {
    const figureCandidates = Array.from(
      doc.querySelectorAll(
        "article figure, main figure, section figure, .c-article-body figure, #body figure, figure, div.fig, div.figure"
      )
    );
    const seenImgs = /* @__PURE__ */ new Set();
    const figures = [];
    for (const figEl of figureCandidates) {
      if (figEl.parentElement?.closest("figure")) continue;
      if (figEl.closest("nav, header, footer, aside.c-article-recommendations")) continue;
      const imgEl = figEl.querySelector("picture img, img.c-article-section__figure-image, img");
      if (!imgEl) continue;
      const rawSrc = imgEl.getAttribute("src") || imgEl.getAttribute("data-src") || imgEl.getAttribute("data-lazy-src") || imgEl.querySelector("source")?.getAttribute("srcset")?.split(/\s+/)[0] || "";
      const thumbUrl = toAbsoluteUrl(rawSrc, pageUrl);
      if (!thumbUrl) continue;
      if (/logo|avatar|icon|orcid|badge|button|pixel/i.test(thumbUrl)) continue;
      if (seenImgs.has(thumbUrl)) continue;
      seenImgs.add(thumbUrl);
      const captionHeadingEl = figEl.querySelector(
        "figcaption, .c-article-section__figure-caption, .fig-label, .figure-caption-title, .caption-title"
      );
      const bottomDescEl = figEl.querySelector(
        '.c-article-section__figure-description, [data-test="bottom-caption"], .figure-caption, .fig-caption, .caption'
      );
      const headingText = cleanText(captionHeadingEl?.textContent) || cleanText(imgEl.getAttribute("alt"));
      const descText = cleanText(bottomDescEl?.textContent);
      let fullCaption = "";
      if (headingText && descText && !descText.includes(headingText)) {
        fullCaption = `${headingText}
${descText}`;
      } else {
        fullCaption = descText || headingText || cleanText(figEl.textContent);
      }
      if (fullCaption.length < 8 && !figEl.id) continue;
      const { number, label } = extractFigureNumberAndLabel(
        headingText || figEl.id || fullCaption,
        figures.length
      );
      const figId = figEl.id || captionHeadingEl?.querySelector("[id]")?.id || `pm-fig-${figures.length + 1}`;
      figEl.setAttribute("data-paper-mentor-fid", figId);
      const highResUrl = upgradeToHighResUrl(thumbUrl, figEl, pageUrl);
      figures.push({
        id: figId,
        label,
        number,
        title: headingText || label,
        caption: fullCaption.slice(0, 6e3),
        thumbUrl,
        highResUrl,
        referencingParagraphIds: []
      });
    }
    return figures;
  }
  function extractStructuredParagraphs(doc, figures) {
    const paragraphs = [];
    const seenElements = /* @__PURE__ */ new Set();
    const pushParagraph = (pEl, sectionTitle, subHeading) => {
      if (seenElements.has(pEl)) return;
      if (pEl.closest(
        "figure, .figure, .fig, figcaption, table, nav, header, footer, aside, .c-article-references, .references, .acknowledgements, [data-paper-mentor-injected]"
      )) {
        return;
      }
      let rawParaText = pEl.textContent || "";
      if (pEl.querySelector("[data-paper-mentor-injected]")) {
        const clone = pEl.cloneNode(true);
        clone.querySelectorAll("[data-paper-mentor-injected]").forEach((el) => el.remove());
        rawParaText = clone.textContent || "";
      }
      const text = cleanText(rawParaText);
      if (text.length < 45) return;
      if (/^(©|Copyright\s|All rights reserved|Received\s+\d|Accepted\s+\d|Published\s+online)/i.test(text)) {
        return;
      }
      seenElements.add(pEl);
      const id = `pm-p-${paragraphs.length + 1}`;
      pEl.setAttribute("data-paper-mentor-pid", id);
      const referencedFigures = findReferencedFiguresInText(text, figures);
      const category = classifySection(sectionTitle);
      const para = {
        id,
        index: paragraphs.length + 1,
        sectionTitle,
        sectionCategory: category,
        subHeading,
        text,
        referencedFigures
      };
      paragraphs.push(para);
      for (const refLabel of referencedFigures) {
        const fig = figures.find((f) => f.label === refLabel);
        if (fig && !fig.referencingParagraphIds.includes(id)) {
          fig.referencingParagraphIds.push(id);
        }
      }
    };
    const natureSections = Array.from(doc.querySelectorAll("section[data-title]"));
    if (natureSections.length >= 2) {
      for (const sec of natureSections) {
        const secTitle = cleanText(sec.getAttribute("data-title")) || "Section";
        if (isIgnoredSection(secTitle)) continue;
        let currentSub2 = "";
        const nodes = Array.from(sec.querySelectorAll("h2, h3, h4, p"));
        for (const node of nodes) {
          const tag = node.tagName.toLowerCase();
          if (tag === "h2" || tag === "h3" || tag === "h4") {
            const hText = cleanText(node.textContent);
            if (hText && hText.toLowerCase() !== secTitle.toLowerCase()) {
              currentSub2 = hText;
            }
          } else if (tag === "p") {
            pushParagraph(node, secTitle, currentSub2 || void 0);
          }
        }
      }
      if (paragraphs.length >= 3) return paragraphs;
    }
    const genericSections = Array.from(
      doc.querySelectorAll(
        "article section, main section, #body section, .article-body section, section.ltx_section, div.tsec, div.section"
      )
    ).filter((sec) => !sec.parentElement?.closest("section.ltx_subsection"));
    if (genericSections.length >= 2) {
      for (const sec of genericSections) {
        const directHeading = sec.querySelector(":scope > h1, :scope > h2, :scope > h3, :scope > header h2, :scope > .section-title");
        const secTitle = cleanText(directHeading?.textContent) || cleanText(sec.getAttribute("aria-label")) || cleanText(sec.getAttribute("data-title")) || "Main Text";
        if (isIgnoredSection(secTitle)) continue;
        let currentSub2 = "";
        const children = Array.from(sec.querySelectorAll("h2, h3, h4, p, div.ltx_para p, .section-paragraph"));
        for (const node of children) {
          if (node.closest("section, div.tsec, div.section") !== sec && genericSections.includes(node.closest("section, div.tsec, div.section"))) {
            continue;
          }
          const tag = node.tagName.toLowerCase();
          if (tag === "h2" || tag === "h3" || tag === "h4") {
            const hText = cleanText(node.textContent);
            if (hText && hText !== secTitle) currentSub2 = hText;
          } else {
            pushParagraph(node, secTitle, currentSub2 || void 0);
          }
        }
      }
      if (paragraphs.length >= 3) return paragraphs;
    }
    const root = doc.querySelector('article, [role="main"], main, .article-content, .c-article-body, #content') || doc.body;
    let currentSection = "Overview";
    let currentSub = "";
    let ignoreCurrent = false;
    const streamNodes = Array.from(root.querySelectorAll("h1, h2, h3, h4, p"));
    for (const node of streamNodes) {
      const tag = node.tagName.toLowerCase();
      if (tag === "h1" || tag === "h2") {
        const h = cleanText(node.textContent);
        if (h && h.length < 140) {
          currentSection = h;
          currentSub = "";
          ignoreCurrent = isIgnoredSection(h);
        }
      } else if (tag === "h3" || tag === "h4") {
        const h = cleanText(node.textContent);
        if (h && h.length < 140) {
          currentSub = h;
        }
      } else if (tag === "p" && !ignoreCurrent) {
        pushParagraph(node, currentSection, currentSub || void 0);
      }
    }
    return paragraphs;
  }
  function detectFileType(url, textHint) {
    const target = (url.split("?")[0] + " " + textHint).toLowerCase();
    if (/\.pdf(\b|$)|download\s+pdf/.test(target)) return "pdf";
    if (/\.xlsx?(\b|$)|download\s+xlsx?/.test(target)) return "xlsx";
    if (/\.(csv|tsv)(\b|$)/.test(target)) return "csv";
    if (/\.docx?(\b|$)/.test(target)) return "docx";
    if (/\.zip(\b|$)/.test(target)) return "zip";
    if (/\.(mp4|mov|avi|webm)(\b|$)|download\s+mp4/.test(target)) return "video";
    return "external";
  }
  function classifyAttachmentCategory(sectionName, title, url, fileType) {
    const combined = `${sectionName} ${title} ${url}`.toLowerCase();
    if (/peer[\s_-]?review|reviewer|decision[\s_-]?letter|author[\s_-]?response|transparent/.test(combined)) {
      return "peer_review";
    }
    if (/reporting[\s_-]?summary|mdar|checklist/.test(combined)) {
      return "reporting_summary";
    }
    if (/source[\s_-]?data|raw[\s_-]?data/.test(combined) || fileType === "xlsx" || fileType === "csv") {
      return "source_data";
    }
    if (fileType === "video" || /\bmovie\b|\bvideo\b/.test(combined)) {
      return "media";
    }
    if (/(github\.com|gitlab\.com|zenodo\.org|figshare\.com|dryad)/.test(url.toLowerCase())) {
      return "code_data_repo";
    }
    return "supplementary";
  }
  function cleanAttachmentTitle(raw, fallback) {
    let t = cleanText(raw).replace(/\(\s*(?:download|view)\s+(?:pdf|xlsx?|csv|mp4|zip|docx?|file)[^)]*\)/gi, "").replace(/\s*\b(?:download|open)\s+(?:pdf|xlsx?|csv|mp4|zip)\b\s*$/i, "").trim();
    if (!t || /^(download|pdf|file|link|here|click here)$/i.test(t)) {
      t = cleanText(fallback) || t || "Supplementary File";
    }
    return t.slice(0, 140);
  }
  function isMainArticlePdfLink(href, pageUrl) {
    const cleanHref = href.split("?")[0].split("#")[0].replace(/\/+$/, "");
    const cleanPage = pageUrl.split("?")[0].split("#")[0].replace(/\/+$/, "");
    if (!cleanHref.toLowerCase().endsWith(".pdf")) return false;
    if (cleanHref === `${cleanPage}.pdf` || cleanHref.includes(`${cleanPage}.pdf`)) return true;
    if (/\/articles\/[^/]+\.pdf$/i.test(cleanHref) && !/MOESM|supp/i.test(cleanHref)) return true;
    if (/\/doi\/pdf\//i.test(cleanHref) && !/suppl/i.test(cleanHref)) return true;
    return false;
  }
  function extractSectionTextByTitle(doc, titleRegex) {
    const parts = [];
    const sections = Array.from(doc.querySelectorAll("section[data-title], article section, main section"));
    for (const sec of sections) {
      const dt = cleanText(sec.getAttribute("data-title"));
      const h = cleanText(sec.querySelector(":scope > h2, :scope > h3, .c-article-section__title")?.textContent);
      const label = dt || h;
      if (label && titleRegex.test(label)) {
        const ps = Array.from(sec.querySelectorAll("p")).map((p) => cleanText(p.textContent)).filter((t) => t.length > 5);
        if (ps.length > 0) {
          parts.push(ps.join("\n"));
        }
      }
    }
    return Array.from(new Set(parts)).join("\n\n");
  }
  function extractAccessions(doc, dataText, codeText, pageUrl) {
    const map = /* @__PURE__ */ new Map();
    const addAcc = (database, accession, url, context) => {
      const key = `${database}:${accession.toUpperCase()}`;
      if (!map.has(key)) {
        map.set(key, { database, accession, url, context });
      }
    };
    const combinedText = `${dataText}
${codeText}`;
    let m;
    const empiarRe = /\b(EMPIAR-\d{4,})\b/gi;
    while ((m = empiarRe.exec(combinedText)) !== null) {
      const id = m[1].toUpperCase();
      addAcc("EMPIAR", id, `https://www.ebi.ac.uk/empiar/${id}/`);
    }
    const emdbRe = /\b(EMD-\d{4,})\b/gi;
    while ((m = emdbRe.exec(combinedText)) !== null) {
      const id = m[1].toUpperCase();
      addAcc("EMDB", id, `https://www.ebi.ac.uk/emdb/${id}`);
    }
    const pdbTextRe = /\bPDB(?:\s+IDs?|\s+codes?|\s*[:#])?\s*([1-9][A-Za-z0-9]{3})\b/gi;
    while ((m = pdbTextRe.exec(combinedText)) !== null) {
      const id = m[1].toUpperCase();
      addAcc("PDB", id, `https://www.rcsb.org/structure/${id}`);
    }
    const anchors = Array.from(doc.querySelectorAll("a[href]"));
    for (const a of anchors) {
      const href = toAbsoluteUrl(a.getAttribute("href"), pageUrl);
      if (!href) continue;
      const pdbLink = href.match(/doi\.org\/10\.2210\/pdb([A-Za-z0-9]{4})\/pdb/i) || href.match(/rcsb\.org\/structure\/([A-Za-z0-9]{4})/i);
      if (pdbLink) {
        const id = pdbLink[1].toUpperCase();
        addAcc("PDB", id, `https://www.rcsb.org/structure/${id}`, cleanText(a.textContent));
        continue;
      }
      if (/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/i.test(href) && !/nature|springer|elsevier|wiley/i.test(href)) {
        const repoMatch = href.match(/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/i);
        if (repoMatch) {
          addAcc("GitHub", repoMatch[1].replace(/\.git$/, ""), href);
        }
        continue;
      }
      if (/zenodo\.org\/records?\/\d+/i.test(href)) {
        const zMatch = href.match(/records?\/(\d+)/i);
        if (zMatch) addAcc("Zenodo", `zenodo.${zMatch[1]}`, href);
      }
    }
    const geoRe = /\b(GSE\d{4,}|GSM\d{4,})\b/g;
    while ((m = geoRe.exec(combinedText)) !== null) {
      addAcc("NCBI GEO", m[1], `https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=${m[1]}`);
    }
    const bpRe = /\b(PRJNA\d+|PRJEB\d+|PRJDB\d+)\b/g;
    while ((m = bpRe.exec(combinedText)) !== null) {
      addAcc("BioProject", m[1], `https://www.ncbi.nlm.nih.gov/bioproject/${m[1]}`);
    }
    const pxRe = /\b(PXD\d{5,})\b/g;
    while ((m = pxRe.exec(combinedText)) !== null) {
      addAcc("ProteomeXchange", m[1], `https://proteomecentral.proteomexchange.org/cgi/GetDataset?ID=${m[1]}`);
    }
    return Array.from(map.values());
  }
  function extractAttachmentsAndDataSections(doc, pageUrl) {
    const dataAvailabilityText = extractSectionTextByTitle(
      doc,
      /^(data\s+availability|data\s+and\s+code\s+availability|availability\s+of\s+data)/i
    );
    const codeAvailabilityText = extractSectionTextByTitle(doc, /^code\s+availability/i);
    const peerReviewHtmlText = extractSectionTextByTitle(
      doc,
      /^(peer\s+review(\s+information)?|decision\s+letter|author\s+response)/i
    );
    const seenUrls = /* @__PURE__ */ new Set();
    const attachments = [];
    const registerAnchor = (a, sectionLabel) => {
      const rawHref = a.getAttribute("href");
      if (!rawHref || rawHref.startsWith("#") || rawHref.startsWith("javascript:")) return;
      const absUrl = toAbsoluteUrl(rawHref, pageUrl);
      if (!absUrl || seenUrls.has(absUrl)) return;
      if (absUrl.split("#")[0].split("?")[0] === pageUrl.split("#")[0].split("?")[0]) return;
      if (isMainArticlePdfLink(absUrl, pageUrl)) return;
      const linkText = cleanText(a.textContent);
      const trackLabel = cleanText(a.getAttribute("data-track-label"));
      const fileType = detectFileType(absUrl, `${linkText} ${trackLabel}`);
      const looksLikeAttachmentUrl = /(MOESM\d+|\/esm\/|mmc\d+\.|suppl|peer[-_ ]?review|source[-_ ]?data|reporting[-_ ]?summary|static-content\.springer)/i.test(
        absUrl
      ) || ["pdf", "xlsx", "csv", "docx", "zip", "video"].includes(fileType);
      if (!looksLikeAttachmentUrl && !/(github\.com|zenodo\.org|figshare\.com)/i.test(absUrl)) {
        return;
      }
      if (fileType === "external" && !/(MOESM|suppl|peer[-_ ]?review|source[-_ ]?data|zenodo|figshare|github)/i.test(absUrl)) {
        return;
      }
      seenUrls.add(absUrl);
      const parentItem = a.closest('[data-test="supp-item"], .c-article-supplementary__item, li, tr, div');
      const fallbackHeading = cleanText(parentItem?.querySelector("h3, h4, .caption, strong")?.textContent) || trackLabel || sectionLabel;
      const title = cleanAttachmentTitle(linkText, fallbackHeading);
      const category = classifyAttachmentCategory(sectionLabel, title, absUrl, fileType);
      const parseSupported = fileType === "pdf" || fileType === "xlsx" || fileType === "csv";
      attachments.push({
        id: `att-${attachments.length + 1}`,
        category,
        title,
        url: absUrl,
        fileType,
        description: sectionLabel || void 0,
        parseSupported
      });
    };
    const explicitContainers = Array.from(
      doc.querySelectorAll(
        'section[data-title*="Supplementary" i], section[data-title*="Source data" i], section[data-title*="Peer review" i], [data-test="supplementary-info"], .c-article-supplementary__item, .Appendices, .supplementary-material, .supporting-information, #supplementary-materials, #peer-review-section'
      )
    );
    for (const container of explicitContainers) {
      const secEl = container.closest("section[data-title]");
      const sectionLabel = cleanText(secEl?.getAttribute("data-title")) || cleanText(container.querySelector("h2, h3")?.textContent) || "Supplementary";
      const links = Array.from(container.querySelectorAll("a[href]"));
      for (const a of links) {
        registerAnchor(a, sectionLabel);
      }
    }
    const articleLinks = Array.from(doc.querySelectorAll("article a[href], main a[href]"));
    for (const a of articleLinks) {
      const href = a.getAttribute("href") || "";
      if (/(MOESM\d+|\/esm\/|mmc\d+\.|peer[-_ ]?review|source[-_ ]?data|\.(xlsx?|csv|tsv|mp4|mov|zip)(\?|$))/i.test(
        href
      ) || a.hasAttribute("data-supp-info-link") || a.getAttribute("data-test") === "supp-info-link") {
        const secEl = a.closest("section");
        const secLabel = cleanText(secEl?.getAttribute("data-title")) || cleanText(secEl?.querySelector("h2, h3")?.textContent) || "Article Resource";
        registerAnchor(a, secLabel);
      }
    }
    const priorityOrder = {
      peer_review: 1,
      source_data: 2,
      reporting_summary: 3,
      supplementary: 4,
      media: 5,
      code_data_repo: 6
    };
    attachments.sort((a, b) => priorityOrder[a.category] - priorityOrder[b.category]);
    const accessions = extractAccessions(doc, dataAvailabilityText, codeAvailabilityText, pageUrl);
    return {
      attachments,
      accessions,
      dataAvailabilityText,
      codeAvailabilityText,
      peerReviewHtmlText
    };
  }
  function extractPaperFromDocument(doc, pageUrl) {
    let hostname = "";
    try {
      hostname = new URL(pageUrl).hostname;
    } catch {
      hostname = "unknown";
    }
    const rawDoi = extractMeta(doc, [
      "citation_doi",
      "prism.doi",
      "DOI",
      "dc.identifier",
      "DC.Identifier"
    ]).replace(/^doi:\s*/i, "").replace(/^https?:\/\/doi\.org\//i, "");
    const title = cleanText(
      doc.querySelector(
        "h1.c-article-title, h1.article-header__title, h1.content-header__title, h1#page-title, h1.ltx_title_document, article h1, main h1"
      )?.textContent
    ) || extractMeta(doc, ["citation_title", "dc.title", "og:title"]) || cleanText(doc.title);
    const journal = extractMeta(doc, ["citation_journal_title", "prism.publicationName", "dc.source"]) || detectPublisher(hostname);
    const publishedDate = extractMeta(doc, [
      "citation_publication_date",
      "citation_online_date",
      "prism.publicationDate",
      "dc.date"
    ]);
    const authors = extractAuthors(doc);
    const figures = extractFigures(doc, pageUrl);
    const paragraphs = extractStructuredParagraphs(doc, figures);
    const extra = extractAttachmentsAndDataSections(doc, pageUrl);
    const abstractParas = paragraphs.filter((p) => p.sectionCategory === "abstract");
    const abstractText = abstractParas.map((p) => p.text).join("\n\n") || extractMeta(doc, ["dc.description", "citation_abstract", "description", "og:description"]) || (paragraphs[0]?.text ?? "");
    const normalizedUrl = pageUrl.split("#")[0].split("?")[0];
    const cacheKey = rawDoi ? `doi:${rawDoi.toLowerCase()}` : `url:${normalizedUrl}`;
    const references = extractReferencesFromDocument(doc, pageUrl, paragraphs);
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
      extractedAt: Date.now()
    };
  }
  function cleanRefNoise(raw) {
    return raw.replace(/\b(Article|CAS|PubMed|PubMed Central|Google Scholar|ADS|CrossRef|Web of Science)\b/g, " ").replace(/\s+/g, " ").trim();
  }
  function collectIntroCitedIndices(doc, paragraphs) {
    const citedHashes = /* @__PURE__ */ new Set();
    const citedNums = /* @__PURE__ */ new Set();
    const introContainers = [];
    const sections = Array.from(doc.querySelectorAll('section, div[id*="sec" i], div.section'));
    for (const sec of sections) {
      const label = cleanText(
        sec.getAttribute("data-title") || sec.querySelector("h1, h2, h3")?.textContent || ""
      ).toLowerCase();
      if (/^(results?|methods?|materials and methods?|experimental|discussion|acknowledg|references?|data availability)/i.test(label)) {
        if (introContainers.length > 0) break;
        continue;
      }
      if (/(intro|introduction|background|main|overview)/i.test(label)) {
        introContainers.push(sec);
      }
    }
    const scanRootElements = introContainers.length > 0 ? introContainers : Array.from(doc.querySelectorAll("article p, main p, .c-article-body p")).slice(0, 12);
    for (const el of scanRootElements) {
      const links = Array.from(el.querySelectorAll('a[href*="#"]'));
      for (const a of links) {
        const href = a.getAttribute("href") || "";
        const hashIdx = href.indexOf("#");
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
        const anchorText = cleanText(a.textContent || "");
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
      const sups = Array.from(el.querySelectorAll("sup"));
      for (const sup of sups) {
        const txt = cleanText(sup.textContent || "");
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
    if (paragraphs && paragraphs.length > 0) {
      const firstResultsIdx = paragraphs.findIndex(
        (p) => /\b(results?|methods?|discussion)\b/i.test(p.sectionTitle)
      );
      const introSlice = firstResultsIdx > 0 ? paragraphs.slice(0, firstResultsIdx) : paragraphs.slice(0, Math.min(8, paragraphs.length));
      for (const p of introSlice) {
        if (/\b(methods?|acknowledg|references?|data availability)\b/i.test(p.sectionTitle)) continue;
        const bracketMatches = p.text.matchAll(/\[(\d{1,3}(?:\s*[,\-–]\s*\d{1,3})*)\]/g);
        for (const m of bracketMatches) {
          for (const token of m[1].split(",")) {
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
  function parseReferenceMetadata(li, index, pageUrl) {
    const refId = li.id || li.querySelector('[id^="ref" i], [id^="CR" i], [id^="bib" i]')?.getAttribute("id") || `ref-${index}`;
    const textNode = li.querySelector(
      ".c-article-references__text, .ref-content, .reference-text, .citation, p"
    ) || li;
    const rawWithLinks = cleanText(textNode.textContent || li.textContent || "");
    const rawText = cleanRefNoise(rawWithLinks).replace(/^(?:\[\d+\]|\d+\.)\s*/, "").trim();
    if (rawText.length < 18) return null;
    let doi = "";
    let pmid = "";
    let url = "";
    const anchors = Array.from(li.querySelectorAll("a[href]"));
    for (const a of anchors) {
      const href = toAbsoluteUrl(a.getAttribute("href"), pageUrl);
      if (!href || href.startsWith("javascript:")) continue;
      const doiMatch = href.match(/doi\.org\/(10\.\d{4,9}\/[^\s?#]+)/i);
      if (doiMatch && !doi) {
        doi = decodeURIComponent(doiMatch[1]).replace(/[.,;)]+$/, "");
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
      if (textDoi) doi = textDoi[1].replace(/[.,;)]+$/, "");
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
    const parenYear = rawText.match(/\((19\d{2}|20\d{2})[a-z]?\)/);
    const anyYear = rawText.match(/\b(19\d{2}|20\d{2})\b/);
    const year = (parenYear?.[1] || anyYear?.[1] || "").trim() || void 0;
    const italicEl = li.querySelector(
      'i, em, .journal, .source, span[data-test="journal-title"]'
    );
    let journal = cleanText(italicEl?.textContent || "").replace(/[.,;:\d\s]+$/, "").trim();
    if (journal.length > 80 || journal.length < 2) journal = "";
    const firstComma = rawText.indexOf(",");
    const beforeEtAl = rawText.split(/\s+et\s+al\.?/i)[0];
    let firstAuthor = "";
    if (firstComma > 1 && firstComma < 32) {
      firstAuthor = rawText.slice(0, firstComma).trim();
    } else if (beforeEtAl && beforeEtAl.length < 40) {
      firstAuthor = beforeEtAl.trim();
    }
    let title = "";
    const explicitTitle = li.querySelector(".article-title, .ref-title, cite.title");
    if (explicitTitle) {
      title = cleanText(explicitTitle.textContent || "").replace(/\.$/, "");
    }
    if (!title) {
      const afterParenYear = rawText.match(/\(\d{4}[a-z]?\)\.\s+([^.?!]{15,240})[.?!]/);
      if (afterParenYear) {
        title = afterParenYear[1].trim();
      }
    }
    if (!title && journal) {
      const jIdx = rawText.indexOf(journal);
      if (jIdx > 20) {
        const beforeJournal = rawText.slice(0, jIdx).replace(/[.,;\s]+$/, "");
        const etAlIdx = beforeJournal.search(/\bet\s+al\.\s+/i);
        if (etAlIdx >= 0) {
          const afterEtAl = beforeJournal.slice(etAlIdx).replace(/^et\s+al\.\s*/i, "").trim();
          if (afterEtAl.length >= 12) title = afterEtAl.replace(/\.$/, "").trim();
        } else {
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
        const sentences = rawText.split(/\.\s+/).map((s) => s.trim()).filter((s) => s.length >= 18 && s.length <= 240 && !/^[A-Z][a-z]+,\s+[A-Z]\.?$/.test(s));
        title = (sentences[1] || sentences[0] || rawText.slice(0, 140)).trim();
      }
    }
    title = title.replace(/^["“]+|["”.,;]+$/g, "").trim();
    if (!title) title = rawText.slice(0, 120);
    return {
      index,
      refId,
      rawText: rawText.slice(0, 500),
      title,
      firstAuthor: firstAuthor || void 0,
      journal: journal || void 0,
      year,
      doi: doi || void 0,
      pmid: pmid || void 0,
      url: url || void 0
    };
  }
  function extractReferencesFromDocument(doc, pageUrl, paragraphs) {
    const selectors = [
      'section[data-title="References"] ol.c-article-references > li',
      'section[aria-labelledby="Bib1"] ol.c-article-references > li',
      "ol.c-article-references > li",
      "#references .ref-list > li",
      "#references ol > li",
      "section.ref-list li.ref-cit, section.ref-list li",
      "ol.references > li",
      "ul.references > li",
      "#bibliography li",
      "ol.ltx_biblist > li.ltx_bibitem",
      ".reference-list li",
      'li[id^="ref-CR" i]',
      'li[id^="bib" i]'
    ];
    let refItems = [];
    for (const sel of selectors) {
      const found = Array.from(doc.querySelectorAll(sel));
      if (found.length >= 2) {
        refItems = found;
        break;
      }
    }
    if (refItems.length === 0) return [];
    const { citedHashes, citedNums } = collectIntroCitedIndices(doc, paragraphs);
    const results = [];
    const seenText = /* @__PURE__ */ new Set();
    for (let i = 0; i < refItems.length && results.length < 80; i++) {
      const li = refItems[i];
      const index = i + 1;
      const parsed = parseReferenceMetadata(li, index, pageUrl);
      if (!parsed) continue;
      const dedupKey = parsed.rawText.slice(0, 80).toLowerCase();
      if (seenText.has(dedupKey)) continue;
      seenText.add(dedupKey);
      const pId = parsed.refId.toLowerCase();
      const innerRefElId = (li.querySelector("[id]")?.getAttribute("id") || "").toLowerCase();
      const citedInIntro = citedHashes.has(pId) || (innerRefElId ? citedHashes.has(innerRefElId) : false) || citedNums.has(index);
      results.push({
        ...parsed,
        citedInIntro
      });
    }
    return results;
  }

  // src/content/highlighter.ts
  var RANGE_START_TO_START = 0;
  var RANGE_START_TO_END = 1;
  var RANGE_END_TO_END = 2;
  var RANGE_END_TO_START = 3;
  function safeCssEscape(val) {
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
      return CSS.escape(val);
    }
    return val.replace(/["\\]/g, "\\$&");
  }
  function collectOriginalTextNodes(container, doc) {
    const walker = doc.createTreeWalker(
      container,
      4
      /* NodeFilter.SHOW_TEXT */
    );
    const segments = [];
    const parts = [];
    let cursor = 0;
    let current = walker.nextNode();
    while (current) {
      const tNode = current;
      const parentEl = tNode.parentElement;
      if (parentEl && !parentEl.closest("[data-paper-mentor-injected]")) {
        const len = tNode.data.length;
        if (len > 0) {
          segments.push({ node: tNode, start: cursor, end: cursor + len });
          parts.push(tNode.data);
          cursor += len;
        }
      }
      current = walker.nextNode();
    }
    return { segments, fullText: parts.join("") };
  }
  function serializeRangeToHighlight(range, doc, params) {
    if (range.collapsed) return null;
    const startEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    const endEl = range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement;
    if (startEl?.closest("[data-paper-mentor-injected]") || endEl?.closest("[data-paper-mentor-injected]")) {
      return null;
    }
    const ancestorEl = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
    const paraEl = ancestorEl?.closest("[data-paper-mentor-pid]") || null;
    const container = paraEl || doc.querySelector('article, main, [role="main"]') || doc.body;
    if (!container) return null;
    const { segments, fullText } = collectOriginalTextNodes(container, doc);
    if (segments.length === 0) return null;
    let selStart = -1;
    let selEnd = -1;
    for (const seg of segments) {
      const nodeRange = doc.createRange();
      nodeRange.selectNodeContents(seg.node);
      if (range.compareBoundaryPoints(RANGE_END_TO_START, nodeRange) >= 0) {
        continue;
      }
      if (range.compareBoundaryPoints(RANGE_START_TO_END, nodeRange) <= 0) {
        break;
      }
      const localStart = range.compareBoundaryPoints(RANGE_START_TO_START, nodeRange) <= 0 ? 0 : range.startContainer === seg.node ? range.startOffset : 0;
      const localEnd = range.compareBoundaryPoints(RANGE_END_TO_END, nodeRange) >= 0 ? seg.node.data.length : range.endContainer === seg.node ? range.endOffset : seg.node.data.length;
      if (selStart === -1) {
        selStart = seg.start + localStart;
      }
      selEnd = seg.start + localEnd;
    }
    if (selStart < 0 || selEnd <= selStart) return null;
    while (selStart < selEnd && /\s/.test(fullText[selStart])) selStart++;
    while (selEnd > selStart && /\s/.test(fullText[selEnd - 1])) selEnd--;
    const exact = fullText.slice(selStart, selEnd);
    if (exact.trim().length < 2) return null;
    const prefix = fullText.slice(Math.max(0, selStart - 32), selStart);
    const suffix = fullText.slice(selEnd, Math.min(fullText.length, selEnd + 32));
    const paragraphId = paraEl?.getAttribute("data-paper-mentor-pid") || void 0;
    const matchedPara = paragraphId ? params.paragraphs?.find((p) => p.id === paragraphId) : void 0;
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
      note: (params.note || "").trim(),
      createdAt: now,
      updatedAt: now
    };
  }
  function commonSuffixLen(a, b) {
    let count = 0;
    const max = Math.min(a.length, b.length);
    while (count < max && a[a.length - 1 - count] === b[b.length - 1 - count]) {
      count++;
    }
    return count;
  }
  function commonPrefixLen(a, b) {
    let count = 0;
    const max = Math.min(a.length, b.length);
    while (count < max && a[count] === b[count]) {
      count++;
    }
    return count;
  }
  function findBestMatchOffsets(fullText, item) {
    if (item.startOffset >= 0 && item.endOffset <= fullText.length && fullText.slice(item.startOffset, item.endOffset) === item.exact) {
      return { start: item.startOffset, end: item.endOffset };
    }
    const candidates = [];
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
    const compactTarget = item.exact.replace(/\s+/g, "");
    if (compactTarget.length >= 4) {
      const indexMap = [];
      const compactChars = [];
      for (let i = 0; i < fullText.length; i++) {
        if (!/\s/.test(fullText[i])) {
          indexMap.push(i);
          compactChars.push(fullText[i]);
        }
      }
      const compactFull = compactChars.join("");
      const cIdx = compactFull.indexOf(compactTarget);
      if (cIdx !== -1) {
        const start = indexMap[cIdx];
        const end = indexMap[cIdx + compactTarget.length - 1] + 1;
        return { start, end };
      }
    }
    return null;
  }
  function removeHighlightFromDom(highlightId, doc) {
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
      if (typeof parent.normalize === "function") {
        parent.normalize();
      }
    }
  }
  function applyHighlightToDom(item, doc) {
    removeHighlightFromDom(item.id, doc);
    const containers = [];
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
      const intersecting = segments.filter((seg) => seg.end > match.start && seg.start < match.end).map((seg) => ({
        node: seg.node,
        localStart: Math.max(0, match.start - seg.start),
        localEnd: Math.min(seg.node.data.length, match.end - seg.start)
      })).filter((slice) => slice.localEnd > slice.localStart);
      if (intersecting.length === 0) continue;
      const insertedMarks = [];
      for (let i = intersecting.length - 1; i >= 0; i--) {
        const slice = intersecting[i];
        let targetNode = slice.node;
        if (slice.localEnd < targetNode.data.length) {
          targetNode.splitText(slice.localEnd);
        }
        if (slice.localStart > 0) {
          targetNode = targetNode.splitText(slice.localStart);
        }
        const mark = doc.createElement("mark");
        mark.className = `pm-user-highlight pm-hl-${item.color}`;
        mark.setAttribute("data-hl-id", item.id);
        if (item.note) {
          mark.setAttribute("title", `📝 ${item.note}`);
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
        const pill = doc.createElement("span");
        pill.className = `pm-hl-note-pill pm-hl-pill-${item.color}`;
        pill.setAttribute("data-hl-note-for", item.id);
        pill.setAttribute("data-paper-mentor-injected", "true");
        pill.setAttribute("title", `点击查看或编辑备注：
${item.note}`);
        const preview = item.note.trim().length > 18 ? item.note.trim().slice(0, 18) + "…" : item.note.trim();
        pill.textContent = `📝 ${preview}`;
        lastMark.insertAdjacentElement("afterend", pill);
      }
      return true;
    }
    return false;
  }
  function restoreAllHighlightsToDom(items, doc) {
    let restored = 0;
    for (const item of items) {
      if (applyHighlightToDom(item, doc)) {
        restored++;
      }
    }
    return restored;
  }

  // src/lib/storage.ts
  var ANNOTATIONS_PREFIX = "paper_mentor_notes_v1:";
  function getAnnotationsStorageKey(cacheKey) {
    return ANNOTATIONS_PREFIX + cacheKey;
  }
  async function loadPaperAnnotations(cacheKey) {
    const key = getAnnotationsStorageKey(cacheKey);
    const res = await chrome.storage.local.get(key);
    const list = res[key];
    return Array.isArray(list) ? list : [];
  }
  async function savePaperAnnotations(cacheKey, notes) {
    const key = getAnnotationsStorageKey(cacheKey);
    await chrome.storage.local.set({ [key]: notes });
  }
  async function upsertPaperAnnotation(cacheKey, item) {
    const notes = await loadPaperAnnotations(cacheKey);
    const idx = notes.findIndex((n) => n.id === item.id);
    if (idx >= 0) {
      notes[idx] = { ...item, updatedAt: Date.now() };
    } else {
      notes.push(item);
    }
    await savePaperAnnotations(cacheKey, notes);
    return notes;
  }
  async function deletePaperAnnotation(cacheKey, highlightId) {
    const notes = await loadPaperAnnotations(cacheKey);
    const filtered = notes.filter((n) => n.id !== highlightId);
    await savePaperAnnotations(cacheKey, filtered);
    return filtered;
  }

  // src/content/index.ts
  var cachedFiguresMap = /* @__PURE__ */ new Map();
  var currentPaperCacheKey = "";
  var currentPaperParagraphs = [];
  var currentAnnotations = [];
  var pendingSelectionRange = null;
  var ACADEMIC_HOSTS = [
    "nature.com",
    "springer.com",
    "biomedcentral.com",
    "cell.com",
    "sciencedirect.com",
    "ncbi.nlm.nih.gov",
    "pnas.org",
    "embopress.org",
    "science.org",
    "wiley.com",
    "biorxiv.org",
    "medrxiv.org",
    "elifesciences.org",
    "arxiv.org",
    "ar5iv",
    "mdpi.com",
    "frontiersin.org",
    "oup.com",
    "acs.org",
    "rsc.org",
    "tandfonline.com",
    "journals.plos.org",
    "rupress.org",
    "genesdev.cshlp.org",
    "jbc.org"
  ];
  function isLikelyAcademicPaperPage() {
    const host = location.hostname.toLowerCase();
    const hasAcademicHost = ACADEMIC_HOSTS.some((h) => host.includes(h));
    const hasDoiMeta = Boolean(
      document.querySelector(
        'meta[name="citation_doi"], meta[name="prism.doi"], meta[name="DOI"], meta[name="dc.identifier"]'
      )
    );
    const articleParagraphs = document.querySelectorAll("article p, main p, section p").length;
    return (hasAcademicHost || hasDoiMeta) && articleParagraphs >= 4;
  }
  function openInPageHdLightbox(imageUrl, fallbackUrl, title, caption) {
    const existing = document.getElementById("pm-hd-lightbox-backdrop");
    if (existing) existing.remove();
    const backdrop = document.createElement("div");
    backdrop.id = "pm-hd-lightbox-backdrop";
    backdrop.setAttribute("data-paper-mentor-injected", "true");
    let scale = 1;
    let panX = 0;
    let panY = 0;
    let isDragging = false;
    let startX = 0;
    let startY = 0;
    backdrop.innerHTML = `
    <div class="pm-lb-container">
      <div class="pm-lb-toolbar">
        <div class="pm-lb-title" title="${escapeHtml(title)}">🖼️ 高清原图检视 · ${escapeHtml(title)}</div>
        <div class="pm-lb-controls">
          <button type="button" data-act="zoom-out">－ 缩小</button>
          <span class="pm-lb-zoom-label">100%</span>
          <button type="button" data-act="zoom-in">＋ 放大</button>
          <button type="button" data-act="reset">重置视图</button>
          <a href="${escapeHtml(imageUrl)}" target="_blank" rel="noopener" class="pm-lb-link">新标签页打开原图 ↗</a>
          <button type="button" data-act="close" class="pm-lb-close">✕ 关闭 (Esc)</button>
        </div>
      </div>
      <div class="pm-lb-stage">
        <img class="pm-lb-img" src="${escapeHtml(imageUrl)}" alt="${escapeHtml(title)}" draggable="false" />
      </div>
      <div class="pm-lb-caption">${escapeHtml(caption)}</div>
    </div>
  `;
    document.body.appendChild(backdrop);
    const img = backdrop.querySelector(".pm-lb-img");
    const stage = backdrop.querySelector(".pm-lb-stage");
    const zoomLabel = backdrop.querySelector(".pm-lb-zoom-label");
    img.onerror = () => {
      if (fallbackUrl && img.src !== fallbackUrl) {
        img.src = fallbackUrl;
      }
    };
    const applyTransform = () => {
      img.style.transform = `translate(${panX}px, ${panY}px) scale(${scale})`;
      zoomLabel.textContent = `${Math.round(scale * 100)}%`;
    };
    stage.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.18 : -0.18;
        scale = Math.min(5, Math.max(0.4, scale + delta));
        applyTransform();
      },
      { passive: false }
    );
    stage.addEventListener("mousedown", (e) => {
      isDragging = true;
      startX = e.clientX - panX;
      startY = e.clientY - panY;
      stage.style.cursor = "grabbing";
    });
    window.addEventListener("mousemove", (e) => {
      if (!isDragging) return;
      panX = e.clientX - startX;
      panY = e.clientY - startY;
      applyTransform();
    });
    window.addEventListener("mouseup", () => {
      isDragging = false;
      stage.style.cursor = "grab";
    });
    backdrop.addEventListener("click", (e) => {
      const target = e.target;
      if (target === backdrop) {
        backdrop.remove();
        return;
      }
      const act = target.getAttribute("data-act");
      if (act === "zoom-in") {
        scale = Math.min(5, scale + 0.35);
        applyTransform();
      } else if (act === "zoom-out") {
        scale = Math.max(0.4, scale - 0.35);
        applyTransform();
      } else if (act === "reset") {
        scale = 1;
        panX = 0;
        panY = 0;
        applyTransform();
      } else if (act === "close") {
        backdrop.remove();
      }
    });
    const onKey = (e) => {
      if (e.key === "Escape") {
        backdrop.remove();
        window.removeEventListener("keydown", onKey);
      }
    };
    window.addEventListener("keydown", onKey);
  }
  function escapeHtml(str) {
    return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  async function syncHighlightsOnPage(cacheKey) {
    if (!cacheKey) return;
    try {
      currentAnnotations = await loadPaperAnnotations(cacheKey);
      restoreAllHighlightsToDom(currentAnnotations, document);
    } catch {
    }
  }
  function enhancePageFiguresAndFloatingPill() {
    if (!isLikelyAcademicPaperPage()) return;
    const paper = extractPaperFromDocument(document, location.href);
    if (paper.paragraphs.length < 3 && paper.figures.length === 0) return;
    currentPaperCacheKey = paper.cacheKey;
    currentPaperParagraphs = paper.paragraphs;
    cachedFiguresMap.clear();
    for (const f of paper.figures) {
      cachedFiguresMap.set(f.id, f);
    }
    syncHighlightsOnPage(paper.cacheKey);
    if (!document.getElementById("pm-floating-dock")) {
      const dock = document.createElement("div");
      dock.id = "pm-floating-dock";
      dock.setAttribute("data-paper-mentor-injected", "true");
      const voiceBtn = document.createElement("button");
      voiceBtn.id = "pm-floating-voice-btn";
      voiceBtn.type = "button";
      voiceBtn.innerHTML = "<span>🎙️ 语音问导师</span>";
      voiceBtn.title = "打开 PaperMentor 语音导师，看图/划词直接开口提问";
      voiceBtn.addEventListener("click", () => {
        chrome.runtime.sendMessage({ type: "OPEN_SIDE_PANEL", targetTab: "voice" }).catch(() => {
        });
      });
      const pill = document.createElement("button");
      pill.id = "pm-floating-launcher";
      pill.type = "button";
      const attPart = paper.attachments.length > 0 ? ` · ${paper.attachments.length} 附件` : "";
      pill.innerHTML = `<span>🧬 AI 论文导师精读</span><small>${paper.figures.length} 图 · ${paper.paragraphs.length} 段${attPart}</small>`;
      pill.addEventListener("click", () => {
        chrome.runtime.sendMessage({ type: "OPEN_SIDE_PANEL" }).catch(() => {
        });
      });
      dock.appendChild(voiceBtn);
      dock.appendChild(pill);
      document.body.appendChild(dock);
    }
    for (const fig of paper.figures) {
      const figEl = document.querySelector(`[data-paper-mentor-fid="${CSS.escape(fig.id)}"]`);
      if (!figEl || figEl.querySelector(".pm-fig-action-bar")) continue;
      const bar = document.createElement("div");
      bar.className = "pm-fig-action-bar";
      bar.setAttribute("data-paper-mentor-injected", "true");
      bar.innerHTML = `
      <span class="pm-fig-badge">PaperMentor · ${escapeHtml(fig.label)}</span>
      <button type="button" class="pm-fig-btn pm-fig-btn-hd">🔍 原地看高清大图 (滚轮缩放)</button>
      <button type="button" class="pm-fig-btn pm-fig-btn-ai">🧬 AI 逐子图精讲</button>
    `;
      bar.querySelector(".pm-fig-btn-hd")?.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openInPageHdLightbox(fig.highResUrl, fig.thumbUrl, fig.title, fig.caption);
      });
      bar.querySelector(".pm-fig-btn-ai")?.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        chrome.runtime.sendMessage({ type: "OPEN_SIDE_PANEL", figureId: fig.id }).catch(() => {
        });
      });
      figEl.insertBefore(bar, figEl.firstChild);
    }
  }
  function renderInlineParagraphAnnotation(analysis) {
    const pEl = document.querySelector(`[data-paper-mentor-pid="${CSS.escape(analysis.paragraphId)}"]`);
    if (!pEl) return;
    const existingId = `pm-inline-note-${analysis.paragraphId}`;
    const existing = document.getElementById(existingId);
    if (existing) existing.remove();
    const card = document.createElement("div");
    card.id = existingId;
    card.className = "pm-inline-mentor-card";
    card.setAttribute("data-paper-mentor-injected", "true");
    const termsHtml = analysis.keyTerms && analysis.keyTerms.length > 0 ? `<div class="pm-inline-terms">${analysis.keyTerms.map((t) => `<span class="pm-inline-term"><b>${escapeHtml(t.term)}</b>：${escapeHtml(t.meaning)}</span>`).join("")}</div>` : "";
    card.innerHTML = `
    <div class="pm-inline-header">
      <span class="pm-inline-role">${escapeHtml(analysis.role || "导师带读")}</span>
      <span class="pm-inline-takeaway">💡 ${escapeHtml(analysis.takeaway || "")}</span>
    </div>
    <div class="pm-inline-body">${escapeHtml(analysis.plainExplanation)}</div>
    ${analysis.logicChain ? `<div class="pm-inline-logic">🔗 <b>逻辑链：</b>${escapeHtml(analysis.logicChain)}</div>` : ""}
    ${termsHtml}
  `;
    pEl.insertAdjacentElement("afterend", card);
  }
  function clearInlineParagraphAnnotations() {
    document.querySelectorAll(".pm-inline-mentor-card").forEach((el) => el.remove());
  }
  function scrollAndHighlightElement(selector) {
    const el = document.querySelector(selector);
    if (!el) return false;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.remove("pm-highlight-pulse");
    void el.offsetWidth;
    el.classList.add("pm-highlight-pulse");
    setTimeout(() => el.classList.remove("pm-highlight-pulse"), 3200);
    return true;
  }
  function clearVoiceSpotlight() {
    document.querySelectorAll(".pm-voice-spotlight").forEach((el) => {
      el.classList.remove("pm-voice-spotlight");
    });
    document.querySelectorAll(".pm-voice-spotlight-tag").forEach((el) => el.remove());
  }
  function getReadingContext() {
    const sel = window.getSelection();
    const selectedText = sel ? sel.toString().trim().slice(0, 1200) : "";
    let selectedParagraphId;
    if (sel && sel.rangeCount > 0 && selectedText) {
      const anchorEl = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement;
      const pNode = anchorEl?.closest("[data-paper-mentor-pid]");
      const pid = pNode?.getAttribute("data-paper-mentor-pid");
      if (pid) selectedParagraphId = pid;
    }
    const vh = window.innerHeight || 800;
    const focusY = vh * 0.4;
    const pCandidates = [];
    document.querySelectorAll("[data-paper-mentor-pid]").forEach((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.bottom > 0 && rect.top < vh && rect.height > 0) {
        const center = rect.top + rect.height / 2;
        const dist = Math.abs(center - focusY);
        const id = el.getAttribute("data-paper-mentor-pid");
        if (id) pCandidates.push({ id, dist });
      }
    });
    pCandidates.sort((a, b) => a.dist - b.dist);
    const visibleParagraphIds = pCandidates.slice(0, 3).map((c) => c.id);
    const fCandidates = [];
    document.querySelectorAll("[data-paper-mentor-fid]").forEach((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.bottom > 0 && rect.top < vh && rect.height > 0) {
        const center = rect.top + rect.height / 2;
        const dist = Math.abs(center - focusY);
        const id = el.getAttribute("data-paper-mentor-fid");
        if (id) fCandidates.push({ id, dist });
      }
    });
    fCandidates.sort((a, b) => a.dist - b.dist);
    const visibleFigureIds = fCandidates.slice(0, 2).map((c) => c.id);
    const lightboxTitleEl = document.querySelector("#pm-hd-lightbox-backdrop .pm-lb-title");
    const activeLightboxTitle = lightboxTitleEl?.textContent?.trim() || void 0;
    return {
      selectedText,
      selectedParagraphId,
      visibleParagraphIds,
      visibleFigureIds,
      activeLightboxTitle
    };
  }
  function locateAndSpotlightTargets(payload) {
    clearVoiceSpotlight();
    const pEls = [];
    for (const pid of payload.paragraphIds || []) {
      const el = document.querySelector(
        `[data-paper-mentor-pid="${CSS.escape(pid)}"]`
      );
      if (el) pEls.push(el);
    }
    const fEls = [];
    for (const fid of payload.figureIds || []) {
      const el = document.querySelector(
        `[data-paper-mentor-fid="${CSS.escape(fid)}"]`
      );
      if (el) fEls.push(el);
    }
    const allTargets = [...pEls, ...fEls];
    for (const el of allTargets) {
      el.classList.add("pm-voice-spotlight");
    }
    const primaryEl = pEls[0] || fEls[0];
    if (primaryEl) {
      const tag = document.createElement("div");
      tag.className = "pm-voice-spotlight-tag";
      tag.setAttribute("data-paper-mentor-injected", "true");
      tag.innerHTML = `<span>🎙️ ${escapeHtml(payload.label || "导师正在讲解此处")}</span><button type="button" title="清除高亮">✕</button>`;
      tag.querySelector("button")?.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        clearVoiceSpotlight();
      });
      primaryEl.insertAdjacentElement("beforebegin", tag);
      primaryEl.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    if (payload.openFigureId && payload.openFigureId !== "none") {
      let fig = cachedFiguresMap.get(payload.openFigureId);
      if (!fig) {
        const fresh = extractPaperFromDocument(document, location.href);
        for (const f of fresh.figures) cachedFiguresMap.set(f.id, f);
        fig = cachedFiguresMap.get(payload.openFigureId);
      }
      if (fig) {
        openInPageHdLightbox(fig.highResUrl, fig.thumbUrl, fig.title, fig.caption);
      }
    }
  }
  function hideSelectionToolbar() {
    document.getElementById("pm-selection-toolbar")?.remove();
  }
  function closeHighlightEditor() {
    document.getElementById("pm-highlight-editor")?.remove();
  }
  function ensurePaperContextInitialized() {
    if (currentPaperCacheKey) return;
    const paper = extractPaperFromDocument(document, location.href);
    currentPaperCacheKey = paper.cacheKey;
    currentPaperParagraphs = paper.paragraphs;
  }
  async function createAndSaveHighlightFromPending(color, openNoteEditor) {
    if (!pendingSelectionRange) return;
    ensurePaperContextInitialized();
    if (!currentPaperCacheKey) return;
    const noteItem = serializeRangeToHighlight(pendingSelectionRange, document, {
      cacheKey: currentPaperCacheKey,
      color,
      note: "",
      paragraphs: currentPaperParagraphs
    });
    pendingSelectionRange = null;
    window.getSelection()?.removeAllRanges();
    hideSelectionToolbar();
    if (!noteItem) return;
    applyHighlightToDom(noteItem, document);
    currentAnnotations = await upsertPaperAnnotation(currentPaperCacheKey, noteItem);
    if (openNoteEditor) {
      const markEl = document.querySelector(
        `mark.pm-user-highlight[data-hl-id="${CSS.escape(noteItem.id)}"]`
      );
      if (markEl) {
        openHighlightEditorPopover(noteItem, markEl);
      }
    }
  }
  function openHighlightEditorPopover(item, anchorEl) {
    closeHighlightEditor();
    hideSelectionToolbar();
    const rect = anchorEl.getBoundingClientRect();
    const top = Math.min(window.innerHeight - 230, Math.max(12, rect.bottom + 8));
    const left = Math.min(window.innerWidth - 320, Math.max(12, rect.left));
    const editor = document.createElement("div");
    editor.id = "pm-highlight-editor";
    editor.setAttribute("data-paper-mentor-injected", "true");
    editor.style.top = `${top}px`;
    editor.style.left = `${left}px`;
    let selectedColor = item.color;
    const colors = [
      { key: "yellow", label: "重点", dot: "🟡" },
      { key: "green", label: "实验", dot: "🟢" },
      { key: "blue", label: "机制", dot: "🔵" },
      { key: "pink", label: "疑问", dot: "🩷" }
    ];
    editor.innerHTML = `
    <div class="pm-ed-head">
      <span class="pm-ed-title">📝 划词备注 ${item.paragraphIndex ? `· P${item.paragraphIndex}` : ""}</span>
      <div class="pm-ed-colors">
        ${colors.map(
      (c) => `<button type="button" class="pm-ed-color-btn ${c.key === selectedColor ? "active" : ""}" data-ed-color="${c.key}" title="${c.label}">${c.dot}</button>`
    ).join("")}
      </div>
      <button type="button" class="pm-ed-close" title="关闭">✕</button>
    </div>
    <div class="pm-ed-quote">“${escapeHtml(item.exact.slice(0, 110))}${item.exact.length > 110 ? "…" : ""}”</div>
    <textarea class="pm-ed-textarea" rows="3" placeholder="写下你的实验思考、思路拆解或疑问（自动持久保存，下次打开论文仍保留）...">${escapeHtml(item.note)}</textarea>
    <div class="pm-ed-actions">
      <button type="button" class="pm-ed-btn pm-ed-del">🗑️ 删除</button>
      <button type="button" class="pm-ed-btn pm-ed-ask">🎙️ 问导师</button>
      <button type="button" class="pm-ed-btn pm-ed-save">💾 保存备注</button>
    </div>
  `;
    document.body.appendChild(editor);
    const textarea = editor.querySelector(".pm-ed-textarea");
    textarea.focus();
    editor.querySelector(".pm-ed-close")?.addEventListener("click", closeHighlightEditor);
    editor.querySelectorAll("[data-ed-color]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedColor = btn.getAttribute("data-ed-color") || "yellow";
        editor.querySelectorAll("[data-ed-color]").forEach((b) => {
          b.classList.toggle("active", b.getAttribute("data-ed-color") === selectedColor);
        });
      });
    });
    editor.querySelector(".pm-ed-save")?.addEventListener("click", async () => {
      const updated = {
        ...item,
        color: selectedColor,
        note: textarea.value.trim(),
        updatedAt: Date.now()
      };
      applyHighlightToDom(updated, document);
      currentAnnotations = await upsertPaperAnnotation(currentPaperCacheKey || item.cacheKey, updated);
      closeHighlightEditor();
    });
    editor.querySelector(".pm-ed-del")?.addEventListener("click", async () => {
      removeHighlightFromDom(item.id, document);
      currentAnnotations = await deletePaperAnnotation(currentPaperCacheKey || item.cacheKey, item.id);
      closeHighlightEditor();
    });
    editor.querySelector(".pm-ed-ask")?.addEventListener("click", () => {
      const noteCtx = textarea.value.trim();
      const prompt = noteCtx ? `请帮我结合上下文解释原文这句话：“${item.exact}”（我的笔记困惑：${noteCtx}）` : `请帮我结合原文定位解释这句话：“${item.exact}”`;
      chrome.runtime.sendMessage({ type: "OPEN_SIDE_PANEL", targetTab: "voice", askText: prompt }).catch(() => {
      });
      closeHighlightEditor();
    });
  }
  function showSelectionToolbar(range) {
    hideSelectionToolbar();
    const rect = range.getBoundingClientRect();
    if (!rect || rect.width === 0 && rect.height === 0) return;
    const top = Math.max(8, rect.top - 46);
    const left = Math.min(window.innerWidth - 270, Math.max(10, rect.left + rect.width / 2 - 125));
    const bar = document.createElement("div");
    bar.id = "pm-selection-toolbar";
    bar.setAttribute("data-paper-mentor-injected", "true");
    bar.style.top = `${top}px`;
    bar.style.left = `${left}px`;
    bar.innerHTML = `
    <button type="button" class="pm-sel-color" data-hl-color="yellow" title="黄色高亮（重点结论）">🟡</button>
    <button type="button" class="pm-sel-color" data-hl-color="green" title="绿色高亮（实验/数据）">🟢</button>
    <button type="button" class="pm-sel-color" data-hl-color="blue" title="蓝色高亮（机制/术语）">🔵</button>
    <button type="button" class="pm-sel-color" data-hl-color="pink" title="粉色高亮（疑问/启发）">🩷</button>
    <span class="pm-sel-sep"></span>
    <button type="button" class="pm-sel-action" data-hl-act="note">📝 备注</button>
    <button type="button" class="pm-sel-action pm-sel-ask" data-hl-act="ask">🎙️ 问导师</button>
  `;
    bar.addEventListener("mousedown", (e) => {
      e.preventDefault();
    });
    bar.querySelectorAll("[data-hl-color]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const color = btn.getAttribute("data-hl-color") || "yellow";
        createAndSaveHighlightFromPending(color, false);
      });
    });
    bar.querySelector('[data-hl-act="note"]')?.addEventListener("click", (e) => {
      e.stopPropagation();
      createAndSaveHighlightFromPending("yellow", true);
    });
    bar.querySelector('[data-hl-act="ask"]')?.addEventListener("click", (e) => {
      e.stopPropagation();
      const txt = pendingSelectionRange?.toString().trim() || "";
      hideSelectionToolbar();
      if (txt) {
        chrome.runtime.sendMessage({
          type: "OPEN_SIDE_PANEL",
          targetTab: "voice",
          askText: `请帮我讲讲原文中这句话：“${txt.slice(0, 500)}”`
        }).catch(() => {
        });
      }
    });
    document.body.appendChild(bar);
  }
  function setupHighlightInteractions() {
    document.addEventListener("mouseup", (e) => {
      const target = e.target;
      if (target?.closest("[data-paper-mentor-injected]")) return;
      if (target?.closest("input, textarea, select")) return;
      if (!isLikelyAcademicPaperPage()) return;
      window.setTimeout(() => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
          hideSelectionToolbar();
          return;
        }
        const txt = sel.toString().trim();
        if (txt.length < 2) {
          hideSelectionToolbar();
          return;
        }
        const range = sel.getRangeAt(0);
        const startEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
        if (startEl?.closest("[data-paper-mentor-injected]")) return;
        pendingSelectionRange = range.cloneRange();
        showSelectionToolbar(range);
      }, 15);
    });
    document.addEventListener("mousedown", (e) => {
      const target = e.target;
      if (!target?.closest("#pm-selection-toolbar")) {
        hideSelectionToolbar();
      }
      if (!target?.closest("#pm-highlight-editor") && !target?.closest(".pm-user-highlight") && !target?.closest(".pm-hl-note-pill")) {
        closeHighlightEditor();
      }
    });
    document.addEventListener("click", (e) => {
      const target = e.target;
      const markEl = target?.closest(".pm-user-highlight");
      const pillEl = target?.closest(".pm-hl-note-pill");
      const hlId = markEl?.getAttribute("data-hl-id") || pillEl?.getAttribute("data-hl-note-for");
      if (!hlId) return;
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim().length > 1) return;
      const item = currentAnnotations.find((a) => a.id === hlId);
      if (item && (markEl || pillEl)) {
        e.preventDefault();
        e.stopPropagation();
        openHighlightEditorPopover(item, markEl || pillEl);
      }
    });
    if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== "local" || !currentPaperCacheKey) return;
        const key = getAnnotationsStorageKey(currentPaperCacheKey);
        if (!changes[key]) return;
        const nextList = Array.isArray(changes[key].newValue) ? changes[key].newValue : [];
        const nextIds = new Set(nextList.map((n) => n.id));
        for (const oldItem of currentAnnotations) {
          if (!nextIds.has(oldItem.id)) {
            removeHighlightFromDom(oldItem.id, document);
          }
        }
        currentAnnotations = nextList;
        restoreAllHighlightsToDom(currentAnnotations, document);
      });
    }
  }
  function arrayBufferToBase64(buf) {
    const bytes = new Uint8Array(buf);
    const chunkSize = 32768;
    let binary = "";
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
      binary += String.fromCharCode(...sub);
    }
    return btoa(binary);
  }
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "EXTRACT_PAPER") {
      try {
        const paper = extractPaperFromDocument(document, location.href);
        currentPaperCacheKey = paper.cacheKey;
        currentPaperParagraphs = paper.paragraphs;
        cachedFiguresMap.clear();
        for (const f of paper.figures) cachedFiguresMap.set(f.id, f);
        enhancePageFiguresAndFloatingPill();
        sendResponse({ ok: true, paper });
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
      }
      return true;
    }
    if (message?.type === "GET_READING_CONTEXT") {
      sendResponse({ ok: true, context: getReadingContext() });
      return true;
    }
    if (message?.type === "LOCATE_TARGETS") {
      locateAndSpotlightTargets(message);
      sendResponse({ ok: true });
      return true;
    }
    if (message?.type === "CLEAR_SPOTLIGHT") {
      clearVoiceSpotlight();
      sendResponse({ ok: true });
      return true;
    }
    if (message?.type === "SCROLL_TO_HIGHLIGHT") {
      const found = scrollAndHighlightElement(
        `mark.pm-user-highlight[data-hl-id="${CSS.escape(message.highlightId)}"]`
      );
      sendResponse({ ok: found });
      return true;
    }
    if (message?.type === "FETCH_ATTACHMENT_BASE64") {
      fetch(message.url, { credentials: "include" }).then((resp) => {
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        return resp.arrayBuffer();
      }).then((buf) => {
        sendResponse({ ok: true, base64: arrayBufferToBase64(buf) });
      }).catch((err) => {
        sendResponse({ ok: false, error: String(err) });
      });
      return true;
    }
    if (message?.type === "SCROLL_TO_PARAGRAPH") {
      const found = scrollAndHighlightElement(
        `[data-paper-mentor-pid="${CSS.escape(message.paragraphId)}"]`
      );
      sendResponse({ ok: found });
      return true;
    }
    if (message?.type === "SCROLL_TO_FIGURE") {
      const found = scrollAndHighlightElement(
        `[data-paper-mentor-fid="${CSS.escape(message.figureId)}"]`
      );
      sendResponse({ ok: found });
      return true;
    }
    if (message?.type === "OPEN_HD_LIGHTBOX") {
      openInPageHdLightbox(
        message.highResUrl,
        message.thumbUrl,
        message.title || "Figure",
        message.caption || ""
      );
      sendResponse({ ok: true });
      return true;
    }
    if (message?.type === "INJECT_INLINE_ANNOTATIONS") {
      const list = message.analyses || [];
      for (const item of list) {
        renderInlineParagraphAnnotation(item);
      }
      sendResponse({ ok: true });
      return true;
    }
    if (message?.type === "CLEAR_INLINE_ANNOTATIONS") {
      clearInlineParagraphAnnotations();
      sendResponse({ ok: true });
      return true;
    }
    return false;
  });
  setupHighlightInteractions();
  setTimeout(() => {
    try {
      enhancePageFiguresAndFloatingPill();
    } catch {
    }
  }, 900);
  setTimeout(() => {
    try {
      enhancePageFiguresAndFloatingPill();
    } catch {
    }
  }, 2500);
})();
