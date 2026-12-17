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
      const text = cleanText(pEl.textContent);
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
    const abstractParas = paragraphs.filter((p) => p.sectionCategory === "abstract");
    const abstractText = abstractParas.map((p) => p.text).join("\n\n") || extractMeta(doc, ["dc.description", "citation_abstract", "description", "og:description"]) || (paragraphs[0]?.text ?? "");
    const normalizedUrl = pageUrl.split("#")[0].split("?")[0];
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
      extractedAt: Date.now()
    };
  }

  // src/content/index.ts
  var cachedFiguresMap = /* @__PURE__ */ new Map();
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
  function enhancePageFiguresAndFloatingPill() {
    if (!isLikelyAcademicPaperPage()) return;
    const paper = extractPaperFromDocument(document, location.href);
    if (paper.paragraphs.length < 3 && paper.figures.length === 0) return;
    cachedFiguresMap.clear();
    for (const f of paper.figures) {
      cachedFiguresMap.set(f.id, f);
    }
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
      pill.innerHTML = `<span>🧬 AI 论文导师精读</span><small>${paper.figures.length} 图 · ${paper.paragraphs.length} 段</small>`;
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
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "EXTRACT_PAPER") {
      try {
        const paper = extractPaperFromDocument(document, location.href);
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
  setTimeout(() => {
    try {
      enhancePageFiguresAndFloatingPill();
    } catch {
    }
  }, 900);
})();
