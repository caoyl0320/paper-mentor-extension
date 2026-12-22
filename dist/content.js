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
    if (h.includes("agupubs.onlinelibrary.wiley.com")) return "AGU (Wiley)";
    if (h.includes("wiley.com")) return "Wiley Online Library";
    if (h.includes("biorxiv.org")) return "bioRxiv";
    if (h.includes("medrxiv.org")) return "medRxiv";
    if (h.includes("elifesciences.org")) return "eLife";
    if (h.includes("arxiv.org") || h.includes("ar5iv")) return "arXiv";
    if (h.includes("mdpi.com")) return "MDPI";
    if (h.includes("frontiersin.org")) return "Frontiers";
    if (h.includes("oup.com")) return "Oxford Academic";
    if (h.includes("pubs.acs.org")) return "ACS Publications";
    if (h.includes("pubs.rsc.org")) return "Royal Society of Chemistry";
    if (h.includes("nejm.org")) return "NEJM";
    if (h.includes("thelancet.com")) return "The Lancet";
    if (h.includes("jamanetwork.com")) return "JAMA Network";
    if (h.includes("bmj.com")) return "BMJ";
    if (h.includes("acpjournals.org")) return "Annals of Internal Medicine";
    if (h.includes("journals.aps.org")) return "APS Physics";
    if (h.includes("pubs.aip.org")) return "AIP Publishing";
    if (h.includes("iopscience.iop.org")) return "IOPscience";
    if (h.includes("opg.optica.org")) return "Optica Publishing";
    if (h.includes("ieeexplore.ieee.org")) return "IEEE Xplore";
    if (h.includes("dl.acm.org")) return "ACM Digital Library";
    if (h.includes("openreview.net")) return "OpenReview";
    if (h.includes("aclanthology.org")) return "ACL Anthology";
    if (h.includes("journals.plos.org") || h.includes("plos.org")) return "PLOS";
    if (h.includes("annualreviews.org")) return "Annual Reviews";
    if (h.includes("tandfonline.com")) return "Taylor & Francis";
    if (h.includes("journals.sagepub.com") || h.includes("sagepub.com")) return "SAGE Journals";
    if (h.includes("cambridge.org")) return "Cambridge Core";
    if (h.includes("jbc.org")) return "JBC (ASBMB)";
    if (h.includes("cshlp.org")) return "Cold Spring Harbor";
    if (h.includes("rupress.org")) return "Rockefeller University Press";
    if (h.includes("journals.biologists.com")) return "Company of Biologists";
    if (h.includes("ashpublications.org")) return "ASH / Blood";
    if (h.includes("sciengine.com")) return "SciEngine (Science China)";
    if (h.includes("cnki.net")) return "CNKI";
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
      extractedAt: Date.now()
    };
  }
  function extractCorrespondingAuthors(doc, allAuthors = []) {
    const results = [];
    const seen = /* @__PURE__ */ new Set();
    const pushAuthor = (info) => {
      const cleanName = cleanText(info.name || "").replace(/[\d*†‡§¶]+$/g, "").trim();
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
    const correspEls = Array.from(
      doc.querySelectorAll(
        '[id^="corresp-"], .c-article-author-correspondence, .corresp, #correspondence, [data-test="correspondence-info"]'
      )
    );
    for (const el of correspEls) {
      const text = cleanText(el.textContent || "");
      const emailMatch = text.match(/([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/);
      const mailtoHref = el.querySelector('a[href^="mailto:"]')?.getAttribute("href") || "";
      const email = mailtoHref ? mailtoHref.replace(/^mailto:/i, "").split("?")[0].trim() : emailMatch?.[1];
      const orcidHref = el.querySelector('a[href*="orcid.org"]')?.getAttribute("href") || "";
      const orcid = orcidHref.match(/\d{4}-\d{4}-\d{4}-\d{3}[\dX]/i)?.[0];
      const nameMatch = text.match(/Correspondence(?:\s+and\s+requests\s+for\s+materials)?\s+(?:should\s+be\s+addressed\s+to|to)\s+([^.,;]+?)(?:\s*\(|\s*\.|$)/i);
      if (nameMatch?.[1]) {
        pushAuthor({ name: nameMatch[1], email, orcid });
      } else {
        const anchorNames = Array.from(el.querySelectorAll('a[data-test="author-name"], a[href*="#auth-"]')).map((a) => cleanText(a.textContent || "")).filter(Boolean);
        for (const n of anchorNames) {
          pushAuthor({ name: n, email, orcid });
        }
      }
    }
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
      const name = cleanText(nameEl?.textContent || "");
      const orcidHref = item.querySelector('a[href*="orcid.org"]')?.getAttribute("href") || "";
      const orcid = orcidHref.match(/\d{4}-\d{4}-\d{4}-\d{3}[\dX]/i)?.[0];
      const mailHref = item.querySelector('a[href^="mailto:"]')?.getAttribute("href") || "";
      const email = mailHref ? mailHref.replace(/^mailto:/i, "").split("?")[0].trim() : void 0;
      if (name) pushAuthor({ name, email, orcid });
    }
    if (results.length === 0 && allAuthors.length > 0) {
      pushAuthor({ name: allAuthors[allAuthors.length - 1] });
    }
    return results.slice(0, 4);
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
      'li[id^="bib" i]',
      ".NLM_citation",
      ".ref-list li",
      ".citations li",
      "#references li",
      ".reference-item",
      '[id^="ref-"]',
      "[data-citation-id]"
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
  function locateHighlightInDom(doc, query) {
    if (query.highlightId) {
      const escaped = safeCssEscape(query.highlightId);
      const existingMark = doc.querySelector(
        `mark.pm-user-highlight[data-hl-id="${escaped}"]`
      );
      if (existingMark) {
        return { element: existingMark, method: "mark" };
      }
    }
    const containers = [];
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
    const exact = (query.exact || "").trim();
    if (exact.length >= 2) {
      const matchItem = {
        startOffset: typeof query.startOffset === "number" ? query.startOffset : -1,
        endOffset: typeof query.endOffset === "number" ? query.endOffset : -1,
        exact,
        prefix: query.prefix || "",
        suffix: query.suffix || ""
      };
      for (const container of containers) {
        const { segments, fullText } = collectOriginalTextNodes(container, doc);
        const match = findBestMatchOffsets(fullText, matchItem);
        if (!match) continue;
        const hitSeg = segments.find((seg) => seg.end > match.start && seg.start < match.end);
        if (hitSeg?.node.parentElement) {
          return { element: hitSeg.node.parentElement, method: "text_quote" };
        }
        return { element: container, method: "text_quote" };
      }
    }
    if (query.paragraphId) {
      const paraEl = doc.querySelector(
        `[data-paper-mentor-pid="${safeCssEscape(query.paragraphId)}"]`
      );
      if (paraEl) {
        return { element: paraEl, method: "paragraph" };
      }
    }
    return { element: null, method: "none" };
  }

  // src/config/hosted.ts
  var DEFAULT_HOSTED_PROXY_URL = true ? "https://papermentor-proxy.caoyl0320.workers.dev".trim().replace(/\/+$/, "") : "";

  // src/lib/storage.ts
  var DEFAULT_SETTINGS = {
    provider: "deepseek",
    apiKey: "",
    baseUrl: "https://api.deepseek.com",
    model: "deepseek-chat",
    enableVision: false,
    visionProvider: "qwen_vl",
    visionApiKey: "",
    visionBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    visionModel: "qwen-vl-max",
    translateTargetLang: "zh-CN",
    translateMode: "bilingual",
    sciHubMirror: "https://sci-hub.se",
    easyScholarKey: "",
    authMode: DEFAULT_HOSTED_PROXY_URL ? "hosted_trial" : "byok",
    hostedProxyUrl: DEFAULT_HOSTED_PROXY_URL,
    licenseCode: "",
    hostedModel: "deepseek-chat",
    uiFontScale: 1.05,
    uiFontFamily: "sans",
    uiLineHeight: "normal"
  };
  var SETTINGS_KEY = "paper_mentor_llm_settings_v1";
  var ANNOTATIONS_PREFIX = "paper_mentor_notes_v1:";
  var METRICS_TTL_MS = 7 * 24 * 3600 * 1e3;
  var CGRAPH_TTL_MS = 3 * 24 * 3600 * 1e3;
  function generateInstallId() {
    try {
      if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return `pm-${crypto.randomUUID()}`;
      }
    } catch {
    }
    return `pm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
  async function loadSettings() {
    const res = await chrome.storage.local.get(SETTINGS_KEY);
    const stored = res[SETTINGS_KEY] || {};
    const merged = { ...DEFAULT_SETTINGS, ...stored };
    let shouldPersist = false;
    if (!merged.clientInstallId) {
      merged.clientInstallId = generateInstallId();
      shouldPersist = true;
    }
    if (!merged.hostedProxyUrl && DEFAULT_HOSTED_PROXY_URL) {
      merged.hostedProxyUrl = DEFAULT_HOSTED_PROXY_URL;
      shouldPersist = true;
    }
    if (!stored.authMode) {
      if (DEFAULT_HOSTED_PROXY_URL && !(stored.apiKey || "").trim()) {
        merged.authMode = "hosted_trial";
      } else if ((stored.apiKey || "").trim()) {
        merged.authMode = "byok";
      }
      shouldPersist = true;
    }
    if (!merged.hostedModel) {
      merged.hostedModel = "deepseek-chat";
    }
    if (shouldPersist) {
      await chrome.storage.local.set({ [SETTINGS_KEY]: merged });
    }
    return merged;
  }
  async function saveSettings(settings) {
    await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
  }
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

  // src/content/pageTranslator.ts
  var state = {
    active: false,
    targetLang: "zh-CN",
    mode: "bilingual",
    translatedCount: 0
  };
  var originalHtmlMap = /* @__PURE__ */ new WeakMap();
  var replacedElements = /* @__PURE__ */ new Set();
  var SKIP_SELECTOR = [
    "[data-paper-mentor-injected]",
    "script",
    "style",
    "noscript",
    "code",
    "pre",
    "math",
    ".MathJax",
    ".katex",
    ".mjx-container",
    "nav",
    "header",
    "footer",
    "aside"
  ].join(", ");
  function collectTranslatableBlocks(doc) {
    const root = doc.querySelector('article, main, [role="main"]') || doc.body;
    if (!root) return [];
    const candidates = Array.from(
      root.querySelectorAll("h1, h2, h3, h4, p, li, figcaption, td, th, blockquote")
    );
    const result = [];
    const seen = /* @__PURE__ */ new Set();
    for (const el of candidates) {
      if (seen.has(el)) continue;
      if (el.closest(SKIP_SELECTOR)) continue;
      if (el.tagName === "LI" && el.querySelector("p, h1, h2, h3, h4, blockquote")) continue;
      if (el.tagName === "BLOCKQUOTE" && el.querySelector("p")) continue;
      const clone = el.cloneNode(true);
      clone.querySelectorAll("[data-paper-mentor-injected]").forEach((n) => n.remove());
      const txt = (clone.textContent || "").replace(/\s+/g, " ").trim();
      if (txt.length < 4) continue;
      if (/^[\d\s.,;:()[\]{}\-–—/=+×%<>±]+$/.test(txt)) continue;
      seen.add(el);
      result.push(el);
    }
    return result;
  }
  function getPageTranslationState() {
    return { ...state };
  }
  function restorePageTranslation(doc) {
    doc.querySelectorAll(".pm-trans-block").forEach((el) => el.remove());
    for (const el of replacedElements) {
      const orig = originalHtmlMap.get(el);
      if (orig !== void 0) {
        el.innerHTML = orig;
        el.removeAttribute("data-pm-translated");
        originalHtmlMap.delete(el);
      }
    }
    replacedElements.clear();
    doc.querySelectorAll("[data-pm-orig-html]").forEach((el) => {
      const htmlEl = el;
      const orig = htmlEl.getAttribute("data-pm-orig-html");
      if (orig !== null) {
        htmlEl.innerHTML = orig;
        htmlEl.removeAttribute("data-pm-orig-html");
        htmlEl.removeAttribute("data-pm-translated");
      }
    });
    state.active = false;
    state.translatedCount = 0;
    return getPageTranslationState();
  }
  async function applyPageTranslation(doc, targetLang, mode, translateBatchFn, onProgress) {
    restorePageTranslation(doc);
    const blocks = collectTranslatableBlocks(doc);
    if (blocks.length === 0) {
      state.active = true;
      state.targetLang = targetLang;
      state.mode = mode;
      state.translatedCount = 0;
      return getPageTranslationState();
    }
    const texts = blocks.map((el) => {
      const clone = el.cloneNode(true);
      clone.querySelectorAll("[data-paper-mentor-injected]").forEach((n) => n.remove());
      return (clone.textContent || "").replace(/\s+/g, " ").trim();
    });
    const batchSize = 14;
    let done = 0;
    for (let i = 0; i < blocks.length; i += batchSize) {
      const sliceBlocks = blocks.slice(i, i + batchSize);
      const sliceTexts = texts.slice(i, i + batchSize);
      const translatedSlice = await translateBatchFn(sliceTexts, targetLang);
      for (let j = 0; j < sliceBlocks.length; j++) {
        const el = sliceBlocks[j];
        const translated = (translatedSlice[j] || "").trim();
        if (!translated) continue;
        if (mode === "bilingual") {
          const div = doc.createElement("div");
          div.className = "pm-trans-block";
          div.setAttribute("data-paper-mentor-injected", "true");
          div.setAttribute("data-pm-trans-lang", targetLang);
          div.textContent = translated;
          el.insertAdjacentElement("afterend", div);
        } else {
          if (!originalHtmlMap.has(el)) {
            originalHtmlMap.set(el, el.innerHTML);
            el.setAttribute("data-pm-orig-html", el.innerHTML);
          }
          el.textContent = translated;
          el.setAttribute("data-pm-translated", targetLang);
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

  // src/lib/translate.ts
  var TRANSLATE_LANGUAGES = [
    { code: "zh-CN", label: "简体中文", nativeName: "简体中文" },
    { code: "zh-TW", label: "繁体中文", nativeName: "繁體中文" },
    { code: "en", label: "英语", nativeName: "English" },
    { code: "ja", label: "日语", nativeName: "日本語" },
    { code: "ko", label: "韩语", nativeName: "한국어" },
    { code: "fr", label: "法语", nativeName: "Français" },
    { code: "de", label: "德语", nativeName: "Deutsch" },
    { code: "es", label: "西班牙语", nativeName: "Español" },
    { code: "pt", label: "葡萄牙语", nativeName: "Português" },
    { code: "ru", label: "俄语", nativeName: "Русский" },
    { code: "ar", label: "阿拉伯语", nativeName: "العربية" },
    { code: "hi", label: "印地语", nativeName: "हिन्दी" },
    { code: "it", label: "意大利语", nativeName: "Italiano" },
    { code: "nl", label: "荷兰语", nativeName: "Nederlands" },
    { code: "tr", label: "土耳其语", nativeName: "Türkçe" },
    { code: "vi", label: "越南语", nativeName: "Tiếng Việt" },
    { code: "th", label: "泰语", nativeName: "ไทย" },
    { code: "id", label: "印尼语", nativeName: "Bahasa Indonesia" },
    { code: "ms", label: "马来语", nativeName: "Bahasa Melayu" },
    { code: "pl", label: "波兰语", nativeName: "Polski" },
    { code: "uk", label: "乌克兰语", nativeName: "Українська" },
    { code: "sv", label: "瑞典语", nativeName: "Svenska" },
    { code: "fa", label: "波斯语", nativeName: "فارسی" },
    { code: "he", label: "希伯来语", nativeName: "עברית" },
    { code: "bn", label: "孟加拉语", nativeName: "বাংলা" },
    { code: "ur", label: "乌尔都语", nativeName: "اردو" },
    { code: "el", label: "希腊语", nativeName: "Ελληνικά" },
    { code: "cs", label: "捷克语", nativeName: "Čeština" },
    { code: "ro", label: "罗马尼亚语", nativeName: "Română" },
    { code: "hu", label: "匈牙利语", nativeName: "Magyar" },
    { code: "da", label: "丹麦语", nativeName: "Dansk" },
    { code: "fi", label: "芬兰语", nativeName: "Suomi" },
    { code: "no", label: "挪威语", nativeName: "Norsk" },
    { code: "ta", label: "泰米尔语", nativeName: "தமிழ்" },
    { code: "te", label: "泰卢固语", nativeName: "తెలుగు" },
    { code: "sw", label: "斯瓦希里语", nativeName: "Kiswahili" },
    { code: "tl", label: "菲律宾语", nativeName: "Filipino" },
    { code: "bg", label: "保加利亚语", nativeName: "Български" },
    { code: "hr", label: "克罗地亚语", nativeName: "Hrvatski" },
    { code: "sk", label: "斯洛伐克语", nativeName: "Slovenčina" },
    { code: "sr", label: "塞尔维亚语", nativeName: "Српски" },
    { code: "ca", label: "加泰罗尼亚语", nativeName: "Català" }
  ];
  function getLanguageLabel(code) {
    const found = TRANSLATE_LANGUAGES.find((l) => l.code === code);
    return found ? `${found.label}` : code;
  }
  function findAbbreviationExpansionInText(term, fullText) {
    const cleanTerm = term.trim().replace(/[.,;:!?()[\]]+$/g, "");
    if (!cleanTerm || !fullText) return null;
    if (cleanTerm.length < 2 || cleanTerm.length > 14) return null;
    if (!/^[A-Za-z][A-Za-z0-9\-/]*$/.test(cleanTerm)) return null;
    if (/^[a-z]+$/.test(cleanTerm)) return null;
    const esc = cleanTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const p1 = new RegExp(`([A-Za-z][A-Za-z0-9\\-/,\\s()]{4,85})\\s*\\(\\s*${esc}\\s*\\)`, "g");
    let m;
    while ((m = p1.exec(fullText)) !== null) {
      const raw = m[1].trim();
      const parts = raw.split(/[.;:!?]\s+/);
      let candidate = parts[parts.length - 1].replace(/^(the|a|an|of|and|with|by|in|for|such as|including)\s+/i, "").trim();
      const words = candidate.split(/\s+/);
      if (words.length > 9) {
        candidate = words.slice(-8).join(" ");
      }
      if (candidate.length >= 5 && candidate.toLowerCase() !== cleanTerm.toLowerCase()) {
        return candidate;
      }
    }
    const p2 = new RegExp(`\\b${esc}\\s*\\(\\s*([A-Za-z][A-Za-z0-9\\-/,\\s]{4,75})\\s*\\)`, "i");
    const m2 = p2.exec(fullText);
    if (m2?.[1]) {
      const candidate = m2[1].split(/[.;:!?]/)[0].trim();
      if (candidate.length >= 5 && candidate.toLowerCase() !== cleanTerm.toLowerCase()) {
        return candidate;
      }
    }
    return null;
  }

  // src/lib/metrics.ts
  function cleanDoi(raw) {
    if (!raw) return "";
    const m = raw.match(/10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+/);
    return m ? m[0].replace(/[.,;)\]]+$/, "") : "";
  }
  function buildSciHubUrl(doiOrUrl, mirror = "https://sci-hub.se") {
    const base = (mirror || "https://sci-hub.se").trim().replace(/\/+$/, "");
    const doi = cleanDoi(doiOrUrl);
    if (doi) {
      return `${base}/${doi}`;
    }
    const cleanUrl = (doiOrUrl || "").trim();
    if (/^https?:\/\//i.test(cleanUrl)) {
      return `${base}/${cleanUrl}`;
    }
    return base;
  }

  // src/content/index.ts
  var cachedFiguresMap = /* @__PURE__ */ new Map();
  var currentPaperCacheKey = "";
  var currentPaperParagraphs = [];
  var currentAnnotations = [];
  var pendingSelectionRange = null;
  var currentSciHubMirror = "https://sci-hub.se";
  var currentTranslateLang = "zh-CN";
  var currentTranslateMode = "bilingual";
  var lastMetricsBarKey = "";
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
    injectJournalMetricsBarAsync(paper.title, paper.journal, paper.doi, paper.cacheKey);
    if (!document.getElementById("pm-floating-dock")) {
      const dock = document.createElement("div");
      dock.id = "pm-floating-dock";
      dock.setAttribute("data-paper-mentor-injected", "true");
      const transBtn = document.createElement("button");
      transBtn.id = "pm-floating-translate-btn";
      transBtn.type = "button";
      transBtn.innerHTML = "<span>🌐 翻译网页</span>";
      transBtn.title = "一键开启/关闭整页翻译（可在侧边栏切换 40+ 全球语言与双语/仅译文模式）";
      transBtn.addEventListener("click", () => {
        toggleFloatingPageTranslation();
      });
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
      dock.appendChild(transBtn);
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
  function flashElement(el) {
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.classList.remove("pm-highlight-pulse", "pm-locate-flash");
    void el.offsetWidth;
    el.classList.add("pm-highlight-pulse", "pm-locate-flash");
    setTimeout(() => el.classList.remove("pm-highlight-pulse", "pm-locate-flash"), 3600);
  }
  function scrollAndHighlightElement(selector) {
    const el = document.querySelector(selector);
    if (!el) return false;
    flashElement(el);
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
  async function createAndSaveHighlightFromPending(color, openNoteEditor, initialNote = "") {
    if (!pendingSelectionRange) return null;
    ensurePaperContextInitialized();
    if (!currentPaperCacheKey) return null;
    const noteItem = serializeRangeToHighlight(pendingSelectionRange, document, {
      cacheKey: currentPaperCacheKey,
      color,
      note: initialNote,
      paragraphs: currentPaperParagraphs
    });
    pendingSelectionRange = null;
    window.getSelection()?.removeAllRanges();
    hideSelectionToolbar();
    if (!noteItem) return null;
    noteItem.sourceType = "webpage";
    noteItem.sourceUrl = location.href.split("#")[0];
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
    return noteItem;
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
  function closeTranslatePopover() {
    document.getElementById("pm-translate-popover")?.remove();
  }
  async function requestTranslateSingle(text, targetLang) {
    const resp = await chrome.runtime.sendMessage({
      type: "TRANSLATE_TEXT",
      text,
      targetLang
    });
    if (resp?.ok && resp.result) {
      return resp.result;
    }
    throw new Error(resp?.error || "翻译服务暂时不可用");
  }
  async function requestTranslateBatch(texts, targetLang) {
    const resp = await chrome.runtime.sendMessage({
      type: "TRANSLATE_BATCH",
      texts,
      targetLang
    });
    if (resp?.ok && Array.isArray(resp.results)) {
      return resp.results;
    }
    throw new Error(resp?.error || "批量翻译失败");
  }
  function openTranslatePopover(sourceText, anchorRect) {
    closeTranslatePopover();
    hideSelectionToolbar();
    const top = Math.min(window.innerHeight - 280, Math.max(12, anchorRect.bottom + 8));
    const left = Math.min(window.innerWidth - 360, Math.max(12, anchorRect.left));
    const pop = document.createElement("div");
    pop.id = "pm-translate-popover";
    pop.setAttribute("data-paper-mentor-injected", "true");
    pop.style.top = `${top}px`;
    pop.style.left = `${left}px`;
    const optionsHtml = TRANSLATE_LANGUAGES.map(
      (l) => `<option value="${escapeHtml(l.code)}" ${l.code === currentTranslateLang ? "selected" : ""}>${escapeHtml(l.label)} (${escapeHtml(l.nativeName)})</option>`
    ).join("");
    const abbrevExpansion = findAbbreviationExpansionInText(
      sourceText,
      currentPaperParagraphs.map((p) => p.text).join(" ")
    );
    const abbrevHtml = abbrevExpansion ? `<div class="pm-tr-abbrev">🧬 本文缩写定义：<b>${escapeHtml(sourceText.trim())}</b> = ${escapeHtml(abbrevExpansion)}</div>` : "";
    pop.innerHTML = `
    <div class="pm-tr-head">
      <span class="pm-tr-title">🌐 划词翻译</span>
      <select class="pm-tr-lang-select">${optionsHtml}</select>
      <button type="button" class="pm-tr-close" title="关闭">✕</button>
    </div>
    ${abbrevHtml}
    <div class="pm-tr-source">${escapeHtml(sourceText.slice(0, 220))}${sourceText.length > 220 ? "…" : ""}</div>
    <div class="pm-tr-result">⏳ 正在翻译...</div>
    <div class="pm-tr-dict" style="display:none;"></div>
    <div class="pm-tr-actions">
      <button type="button" class="pm-ed-btn" data-tr-act="speak" title="朗读原文">🔊 朗读</button>
      <button type="button" class="pm-ed-btn" data-tr-act="copy">📋 复制</button>
      <button type="button" class="pm-ed-btn pm-ed-save" data-tr-act="note">📝 存入备注</button>
      <span class="pm-tr-meta"></span>
    </div>
  `;
    document.body.appendChild(pop);
    const selectEl = pop.querySelector(".pm-tr-lang-select");
    const resultEl = pop.querySelector(".pm-tr-result");
    const dictEl = pop.querySelector(".pm-tr-dict");
    const metaEl = pop.querySelector(".pm-tr-meta");
    let lastTranslated = "";
    const runTranslate = async (lang) => {
      resultEl.textContent = "⏳ 正在翻译...";
      dictEl.style.display = "none";
      dictEl.innerHTML = "";
      try {
        const res = await requestTranslateSingle(sourceText, lang);
        lastTranslated = res.translatedText;
        resultEl.textContent = res.translatedText || "（无译文）";
        const srcTag = res.detectedSourceLang ? `${res.detectedSourceLang} → ${lang}` : lang;
        metaEl.textContent = `${srcTag} · ${res.engine === "llm" ? "AI" : "Gtx"}`;
        if (res.dictEntries && res.dictEntries.length > 0) {
          dictEl.innerHTML = res.dictEntries.map(
            (d) => `<div class="pm-tr-dict-row"><span class="pm-tr-pos">${escapeHtml(d.pos)}</span>${escapeHtml(d.terms.join("；"))}</div>`
          ).join("");
          dictEl.style.display = "block";
        }
      } catch (err) {
        resultEl.textContent = `❌ 翻译失败：${err.message || err}`;
      }
    };
    pop.querySelector(".pm-tr-close")?.addEventListener("click", closeTranslatePopover);
    selectEl.addEventListener("change", async () => {
      currentTranslateLang = selectEl.value;
      try {
        const s = await loadSettings();
        await saveSettings({ ...s, translateTargetLang: currentTranslateLang });
      } catch {
      }
      runTranslate(currentTranslateLang);
    });
    pop.querySelector('[data-tr-act="speak"]')?.addEventListener("click", () => {
      if (typeof speechSynthesis !== "undefined") {
        speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(sourceText.slice(0, 300));
        u.lang = "en-US";
        speechSynthesis.speak(u);
      }
    });
    pop.querySelector('[data-tr-act="copy"]')?.addEventListener("click", async (e) => {
      if (!lastTranslated) return;
      try {
        await navigator.clipboard.writeText(lastTranslated);
        e.target.textContent = "✓ 已复制";
        setTimeout(() => {
          e.target.textContent = "📋 复制";
        }, 1400);
      } catch {
      }
    });
    pop.querySelector('[data-tr-act="note"]')?.addEventListener("click", async () => {
      if (pendingSelectionRange) {
        await createAndSaveHighlightFromPending("blue", false, lastTranslated ? `[译] ${lastTranslated}` : "");
      }
      closeTranslatePopover();
    });
    runTranslate(currentTranslateLang);
  }
  function updateFloatingTranslateButtonUi() {
    const btn = document.getElementById("pm-floating-translate-btn");
    if (!btn) return;
    const st = getPageTranslationState();
    btn.classList.toggle("active", st.active);
    btn.innerHTML = st.active ? `<span>🌐 已译·${escapeHtml(getLanguageLabel(st.targetLang))}（点此还原）</span>` : "<span>🌐 翻译网页</span>";
  }
  async function toggleFloatingPageTranslation(forceLang, forceMode) {
    const st = getPageTranslationState();
    if (!forceLang && !forceMode && st.active) {
      restorePageTranslation(document);
      updateFloatingTranslateButtonUi();
      return;
    }
    const targetLang = forceLang || currentTranslateLang || "zh-CN";
    const mode = forceMode || currentTranslateMode || "bilingual";
    currentTranslateLang = targetLang;
    currentTranslateMode = mode;
    const btn = document.getElementById("pm-floating-translate-btn");
    if (btn) btn.innerHTML = "<span>⏳ 正在翻译网页...</span>";
    try {
      await applyPageTranslation(
        document,
        targetLang,
        mode,
        requestTranslateBatch,
        (done, total) => {
          if (btn) btn.innerHTML = `<span>⏳ 翻译中 ${done}/${total}...</span>`;
        }
      );
    } catch {
    }
    updateFloatingTranslateButtonUi();
  }
  function renderJournalMetricsBar(metrics, fallbackDoi) {
    const existing = document.getElementById("pm-journal-metrics-bar");
    if (existing) existing.remove();
    const h1 = document.querySelector("article h1, main h1, h1.c-article-title, h1");
    if (!h1) return;
    const bar = document.createElement("div");
    bar.id = "pm-journal-metrics-bar";
    bar.setAttribute("data-paper-mentor-injected", "true");
    const doi = metrics.resolvedDoi || fallbackDoi || "";
    const ifLabel = metrics.impactFactor !== void 0 ? metrics.ifSource === "openalex_2yr" ? `2yr-IF ≈ ${metrics.impactFactor}` : `IF ${metrics.impactFactor}` : "";
    const sciHubUrl = buildSciHubUrl(doi || location.href, currentSciHubMirror);
    bar.innerHTML = `
    <span style="font-weight:700;color:#0f766e;">📊 ${escapeHtml(metrics.journal)}</span>
    ${ifLabel ? `<span class="pm-jm-badge pm-jm-if" title="来源: ${metrics.ifSource === "easyscholar" ? "EasyScholar 官方" : metrics.ifSource === "curated_jcr" ? "JCR 参考值" : "OpenAlex 2年均引"}">${escapeHtml(ifLabel)}</span>` : ""}
    ${metrics.jcrQuartile ? `<span class="pm-jm-badge pm-jm-q">JCR ${escapeHtml(metrics.jcrQuartile)}</span>` : ""}
    ${metrics.casQuartile ? `<span class="pm-jm-badge pm-jm-cas">${escapeHtml(metrics.casQuartile)}</span>` : ""}
    ${metrics.hIndex ? `<span class="pm-jm-badge pm-jm-cite">h-index ${metrics.hIndex}</span>` : ""}
    ${typeof metrics.citedByCount === "number" ? `<span class="pm-jm-badge pm-jm-cite">被引 ${metrics.citedByCount}</span>` : ""}
    <span class="pm-jm-spacer"></span>
    ${metrics.oaPdfUrl ? `<button type="button" class="pm-jm-btn pm-jm-oa" data-jm-oa="1" title="在 PaperMentor PDF 阅读器中打开官方免费 PDF（支持批注和定位）">🟢 免费OA PDF</button>` : ""}
    <a class="pm-jm-btn pm-jm-scihub" href="${escapeHtml(sciHubUrl)}" target="_blank" rel="noopener" title="新标签页打开 Sci-Hub 下载该文献">🔓 Sci-Hub 下载</a>
    <button type="button" class="pm-jm-close" title="隐藏指标栏">✕</button>
  `;
    bar.querySelector('[data-jm-oa="1"]')?.addEventListener("click", () => {
      if (!metrics.oaPdfUrl) return;
      chrome.runtime.sendMessage({
        type: "OPEN_PDF_VIEWER",
        src: metrics.oaPdfUrl,
        paperKey: currentPaperCacheKey,
        title: h1.textContent?.trim() || "OA PDF"
      }).catch(() => {
        window.open(metrics.oaPdfUrl, "_blank", "noopener");
      });
    });
    bar.querySelector(".pm-jm-close")?.addEventListener("click", () => bar.remove());
    h1.insertAdjacentElement("afterend", bar);
  }
  async function injectJournalMetricsBarAsync(title, journal, doi, cacheKey) {
    if (!cacheKey || cacheKey === lastMetricsBarKey) return;
    lastMetricsBarKey = cacheKey;
    try {
      const s = await loadSettings();
      if (s.sciHubMirror) currentSciHubMirror = s.sciHubMirror;
      if (s.translateTargetLang) currentTranslateLang = s.translateTargetLang;
      if (s.translateMode) currentTranslateMode = s.translateMode;
    } catch {
    }
    try {
      const resp = await chrome.runtime.sendMessage({
        type: "FETCH_JOURNAL_METRICS",
        journal,
        doi,
        title
      });
      if (resp?.ok && resp.metrics) {
        renderJournalMetricsBar(resp.metrics, doi);
      }
    } catch {
    }
  }
  function showSelectionToolbar(range) {
    hideSelectionToolbar();
    const rect = range.getBoundingClientRect();
    if (!rect || rect.width === 0 && rect.height === 0) return;
    const top = Math.max(8, rect.top - 46);
    const left = Math.min(window.innerWidth - 335, Math.max(10, rect.left + rect.width / 2 - 165));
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
    <button type="button" class="pm-sel-action pm-sel-trans" data-hl-act="translate">🌐 翻译</button>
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
    bar.querySelector('[data-hl-act="translate"]')?.addEventListener("click", (e) => {
      e.stopPropagation();
      const txt = pendingSelectionRange?.toString().trim() || "";
      const r = pendingSelectionRange?.getBoundingClientRect() || rect;
      if (txt) {
        openTranslatePopover(txt, r);
      }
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
      if (!target?.closest("#pm-translate-popover") && !target?.closest('[data-hl-act="translate"]')) {
        closeTranslatePopover();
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
    if (message?.type === "LOCATE_HIGHLIGHT" || message?.type === "SCROLL_TO_HIGHLIGHT") {
      const query = {
        highlightId: message.highlightId,
        exact: message.exact,
        prefix: message.prefix,
        suffix: message.suffix,
        paragraphId: message.paragraphId,
        startOffset: message.startOffset,
        endOffset: message.endOffset
      };
      (async () => {
        ensurePaperContextInitialized();
        let res = locateHighlightInDom(document, query);
        if (!res.element && currentPaperCacheKey) {
          await syncHighlightsOnPage(currentPaperCacheKey);
          res = locateHighlightInDom(document, query);
        }
        if (!res.element) {
          try {
            const fresh = extractPaperFromDocument(document, location.href);
            currentPaperParagraphs = fresh.paragraphs;
            if (currentPaperCacheKey) {
              restoreAllHighlightsToDom(currentAnnotations, document);
            }
          } catch {
          }
          res = locateHighlightInDom(document, query);
        }
        if (res.element) {
          flashElement(res.element);
          sendResponse({ ok: true, method: res.method });
        } else {
          sendResponse({ ok: false, method: "none" });
        }
      })();
      return true;
    }
    if (message?.type === "TRANSLATE_PAGE") {
      toggleFloatingPageTranslation(message.targetLang, message.mode).then(() => {
        sendResponse({ ok: true, state: getPageTranslationState() });
      }).catch((err) => {
        sendResponse({ ok: false, error: String(err) });
      });
      return true;
    }
    if (message?.type === "RESTORE_PAGE") {
      const st = restorePageTranslation(document);
      updateFloatingTranslateButtonUi();
      sendResponse({ ok: true, state: st });
      return true;
    }
    if (message?.type === "GET_TRANSLATE_STATE") {
      sendResponse({ ok: true, state: getPageTranslationState() });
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
      const sel = `[data-paper-mentor-pid="${CSS.escape(message.paragraphId)}"]`;
      let found = scrollAndHighlightElement(sel);
      if (!found) {
        try {
          extractPaperFromDocument(document, location.href);
          found = scrollAndHighlightElement(sel);
        } catch {
        }
      }
      sendResponse({ ok: found });
      return true;
    }
    if (message?.type === "SCROLL_TO_FIGURE") {
      const sel = `[data-paper-mentor-fid="${CSS.escape(message.figureId)}"]`;
      let found = scrollAndHighlightElement(sel);
      if (!found) {
        try {
          extractPaperFromDocument(document, location.href);
          found = scrollAndHighlightElement(sel);
        } catch {
        }
      }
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
