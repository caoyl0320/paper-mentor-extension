import * as esbuild from 'esbuild';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';

// Bundle parsers.ts to ESM in memory for testing
const built = await esbuild.build({
  entryPoints: ['src/content/parsers.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  target: ['node22'],
});

const code = built.outputFiles[0].text;
const dataUrl = 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const { extractPaperFromDocument } = await import(dataUrl);

if (fs.existsSync('/tmp/test_nature.html')) {
  const html = fs.readFileSync('/tmp/test_nature.html', 'utf8');
  const dom = new JSDOM(html, { url: 'https://www.nature.com/articles/s41467-026-69375-3' });
  const paper = extractPaperFromDocument(
    dom.window.document,
    'https://www.nature.com/articles/s41467-026-69375-3'
  );

  console.log('=== Nature Communications Real Paper Extraction Test ===');
  console.log('Title:', paper.title);
  console.log('DOI:', paper.doi);
  console.log('Journal:', paper.journal);
  console.log('Authors (first 5):', paper.authors.slice(0, 5));
  console.log('Paragraphs extracted:', paper.paragraphs.length);
  const byCat = {};
  for (const p of paper.paragraphs) {
    byCat[p.sectionCategory] = (byCat[p.sectionCategory] || 0) + 1;
  }
  console.log('Paragraphs by category:', byCat);
  console.log('Figures extracted:', paper.figures.length);
  for (const f of paper.figures) {
    console.log(
      `  - [${f.label}] (id=${f.id}) refs=${f.referencingParagraphIds.length} paras | highRes=${f.highResUrl.slice(0, 85)}... | captionLen=${f.caption.length}`
    );
  }

  if (paper.figures.length !== 7) {
    throw new Error(`Expected 7 figures, got ${paper.figures.length}`);
  }
  if (!paper.figures[0].highResUrl.includes('/full/')) {
    throw new Error(`Expected high-res /full/ URL, got ${paper.figures[0].highResUrl}`);
  }
  if (paper.paragraphs.length < 30) {
    throw new Error(`Expected >= 30 main paragraphs, got ${paper.paragraphs.length}`);
  }
}

// Synthetic Cell / ScienceDirect test
const cellHtml = `
<!DOCTYPE html>
<html>
<head>
  <meta name="citation_doi" content="10.1016/j.cell.2026.01.001" />
  <meta name="citation_journal_title" content="Cell" />
</head>
<body>
  <article>
    <h1 class="article-header__title">Structural mechanism of chromatin remodeling in stem cells</h1>
    <section data-title="Summary">
      <h2>Summary</h2>
      <p>Chromatin remodeling complexes orchestrate lineage specification during early embryonic stem cell differentiation through dynamic nucleosome sliding.</p>
    </section>
    <section>
      <h2>Results</h2>
      <h3>Cryo-EM architecture of the active complex</h3>
      <p>To determine how the ATPase motor engages nucleosomal DNA, we reconstituted the full complex and solved its structure at 2.8 Å resolution (Figure 1A and 1B).</p>
      <figure id="fig1">
        <figcaption>Figure 1. Cryo-EM structure of the chromatin remodeler</figcaption>
        <img src="https://ars.els-cdn.com/content/image/1-s2.0-S009286742600001X-gr1.jpg" />
        <div class="figure-caption">(A) Domain organization. (B) Cryo-EM density map at 2.8 Å resolution.</div>
      </figure>
    </section>
  </article>
</body>
</html>`;

const cellDom = new JSDOM(cellHtml, { url: 'https://www.cell.com/cell/fulltext/S0092-8674(26)00001-X' });
const cellPaper = extractPaperFromDocument(
  cellDom.window.document,
  'https://www.cell.com/cell/fulltext/S0092-8674(26)00001-X'
);
console.log('\n=== Cell Press Synthetic Test ===');
console.log('Journal:', cellPaper.journal, '| DOI:', cellPaper.doi);
console.log('Fig 1 High-Res URL:', cellPaper.figures[0]?.highResUrl);
console.log('Fig 1 referencing paras:', cellPaper.figures[0]?.referencingParagraphIds);
if (!cellPaper.figures[0]?.highResUrl.endsWith('-gr1_lrg.jpg')) {
  throw new Error('Cell Press high-res _lrg.jpg upgrade failed');
}
if (cellPaper.figures[0]?.referencingParagraphIds.length !== 1) {
  throw new Error('Cell Press figure cross-reference linking failed');
}

// Bundle locator.ts and voice.ts for v0.2 unit testing
const locatorBuilt = await esbuild.build({
  entryPoints: ['src/lib/locator.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  target: ['node22'],
});
const locatorMod = await import(
  'data:text/javascript;base64,' + Buffer.from(locatorBuilt.outputFiles[0].text).toString('base64')
);

const voiceBuilt = await esbuild.build({
  entryPoints: ['src/lib/voice.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  target: ['node22'],
});
const voiceMod = await import(
  'data:text/javascript;base64,' + Buffer.from(voiceBuilt.outputFiles[0].text).toString('base64')
);

const { parseLocateHeader, retrieveRelevantParagraphsForQuestion } = locatorMod;
const { cleanTextForSpeech } = voiceMod;

console.log('\n=== v0.2 Locator & Streaming Header Tests ===');

// Test 1: Streaming partial locate tag suppression
const partial1 = parseLocateHeader('[[LOCATE: paragraphs=pm-p-11', cellPaper);
if (partial1.headerReady !== false || partial1.displayMarkdown !== '') {
  throw new Error('Expected partial LOCATE header to wait before rendering');
}

// Test 2: Full locate tag normalization (P1 -> pm-p-1, Figure 1 -> fig1)
const fullRes = parseLocateHeader(
  '[[LOCATE: paragraphs=P2, pm-p-1 | figures=Figure 1 | open_figure=Fig. 1]]\n你看左边我刚高亮的 Results 第 2 段...',
  cellPaper
);
if (!fullRes.headerReady || !fullRes.hasLocateTag) {
  throw new Error('Expected complete LOCATE header to parse');
}
if (!fullRes.paragraphIds.includes('pm-p-2') || !fullRes.paragraphIds.includes('pm-p-1')) {
  throw new Error(`Paragraph normalization failed: ${JSON.stringify(fullRes.paragraphIds)}`);
}
if (!fullRes.figureIds.includes('fig1') || fullRes.openFigureId !== 'fig1') {
  throw new Error(`Figure normalization failed: ${JSON.stringify(fullRes)}`);
}
if (!fullRes.displayMarkdown.startsWith('你看左边')) {
  throw new Error(`Expected LOCATE line to be stripped, got: ${fullRes.displayMarkdown}`);
}

// Test 3: Plain non-locate response passes straight through
const plainRes = parseLocateHeader('这是普通回答，不带定位头。', cellPaper);
if (!plainRes.headerReady || plainRes.hasLocateTag || plainRes.displayMarkdown !== '这是普通回答，不带定位头。') {
  throw new Error('Expected plain response to pass straight through');
}

// Test 4: Retriever on real Nature paper if present
if (fs.existsSync('/tmp/test_nature.html')) {
  const html = fs.readFileSync('/tmp/test_nature.html', 'utf8');
  const dom = new JSDOM(html, { url: 'https://www.nature.com/articles/s41467-026-69375-3' });
  const naturePaper = extractPaperFromDocument(
    dom.window.document,
    'https://www.nature.com/articles/s41467-026-69375-3'
  );
  const hits = retrieveRelevantParagraphsForQuestion(
    naturePaper,
    '作者在 Fig. 1 里的单分子共定位实验是怎么做的？EB47 对 PARP1 有什么影响？',
    null,
    8
  );
  console.log(
    'Nature retriever hits:',
    hits.map((p) => `P${p.index}(${p.sectionCategory})`).join(', ')
  );
  const hasFig1Ref = hits.some((p) => p.referencedFigures.includes('Fig. 1'));
  if (!hasFig1Ref || hits.length === 0) {
    throw new Error('Expected retriever to recall paragraphs referencing Fig. 1');
  }
}

// Test 5: cleanTextForSpeech
const speech = cleanTextForSpeech(
  '[[LOCATE: paragraphs=pm-p-1 | figures=Fig1]]\n## 结论\n请看 **PARP1** 在 Fig. 1a（见 P11）的表现，详情见 [链接](https://example.com)。'
);
console.log('Cleaned TTS text:', speech);
if (
  speech.includes('LOCATE') ||
  speech.includes('**') ||
  speech.includes('https://') ||
  !speech.includes('PARP1') ||
  !speech.includes('Figure 1a') ||
  !speech.includes('第11段')
) {
  throw new Error(`cleanTextForSpeech failed: ${speech}`);
}

// ==================== v0.3 TESTS: HIGHLIGHTER + ATTACHMENTS + PDF/XLSX ====================
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const hlBuilt = await esbuild.build({
  entryPoints: ['src/content/highlighter.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  target: ['node22'],
});
const {
  serializeRangeToHighlight,
  restoreAllHighlightsToDom,
  removeHighlightFromDom,
} = await import(
  'data:text/javascript;base64,' + Buffer.from(hlBuilt.outputFiles[0].text).toString('base64')
);

console.log('\n=== v0.3 Persistent Highlighter Dual-Anchor Tests ===');
if (fs.existsSync('/tmp/test_nature.html')) {
  const natureHtml = fs.readFileSync('/tmp/test_nature.html', 'utf8');
  const dom1 = new JSDOM(natureHtml, { url: 'https://www.nature.com/articles/s41467-026-69375-3' });
  const doc1 = dom1.window.document;
  const paper1 = extractPaperFromDocument(doc1, 'https://www.nature.com/articles/s41467-026-69375-3');

  // Find a paragraph with inline markup (<i>, <sup>, <a>)
  const targetParaEl =
    Array.from(doc1.querySelectorAll('[data-paper-mentor-pid]')).find(
      (el) => el.querySelector('sup') || el.querySelector('i')
    ) || doc1.querySelector('[data-paper-mentor-pid]');

  if (!targetParaEl) throw new Error('No tagged paragraph found in Nature DOM');

  const textNodes = [];
  const walker = doc1.createTreeWalker(targetParaEl, 4);
  let tn = walker.nextNode();
  while (tn) {
    if (tn.data.trim().length > 0) textNodes.push(tn);
    tn = walker.nextNode();
  }
  if (textNodes.length < 2) throw new Error('Expected paragraph with multiple text nodes');

  const range = doc1.createRange();
  range.setStart(textNodes[0], Math.min(5, textNodes[0].data.length));
  const endNode = textNodes[Math.min(2, textNodes.length - 1)];
  range.setEnd(endNode, Math.max(1, Math.min(12, endNode.data.length)));

  const serialized = serializeRangeToHighlight(range, doc1, {
    cacheKey: paper1.cacheKey,
    color: 'green',
    note: '这个关键蛋白互作实验设计得非常巧！',
    paragraphs: paper1.paragraphs,
  });

  if (!serialized || serialized.exact.length < 5) {
    throw new Error('Failed to serialize cross-tag range to PaperHighlightNote');
  }
  console.log('Serialized highlight:', serialized.paragraphId, '| exact:', JSON.stringify(serialized.exact.slice(0, 60)));

  // Simulate reopening the webpage in a fresh browser session (new JSDOM) + injected PaperMentor card interference
  const dom2 = new JSDOM(natureHtml, { url: 'https://www.nature.com/articles/s41467-026-69375-3' });
  const doc2 = dom2.window.document;
  extractPaperFromDocument(doc2, 'https://www.nature.com/articles/s41467-026-69375-3');

  const paraEl2 = doc2.querySelector(`[data-paper-mentor-pid="${serialized.paragraphId}"]`);
  const injectedInterference = doc2.createElement('span');
  injectedInterference.setAttribute('data-paper-mentor-injected', 'true');
  injectedInterference.textContent = '[INJECTED INTERFERENCE TEXT]';
  paraEl2.prepend(injectedInterference);

  const restoredCount = restoreAllHighlightsToDom([serialized], doc2);
  if (restoredCount !== 1) {
    throw new Error(`Expected 1 highlight restored in fresh DOM, got ${restoredCount}`);
  }
  const restoredMarks = Array.from(doc2.querySelectorAll(`mark.pm-user-highlight[data-hl-id="${serialized.id}"]`));
  const restoredText = restoredMarks.map((m) => m.textContent).join('');
  if (restoredText !== serialized.exact) {
    throw new Error(`Restored text mismatch!\nExpected: ${serialized.exact}\nGot: ${restoredText}`);
  }
  const notePill = doc2.querySelector(`[data-hl-note-for="${serialized.id}"]`);
  if (!notePill || !notePill.textContent.includes('📝')) {
    throw new Error('Expected inline note pill after restored highlight');
  }

  // Test clean DOM removal
  removeHighlightFromDom(serialized.id, doc2);
  if (doc2.querySelectorAll(`mark[data-hl-id="${serialized.id}"]`).length !== 0) {
    throw new Error('Expected highlight marks to be removed cleanly');
  }
  console.log('Cross-tag highlight serialization, interference-safe restoration, and removal PASSED!');

  console.log('\n=== v0.3 Nature Attachment & Accession Radar Tests ===');
  console.log('Attachments found:', paper1.attachments.length);
  for (const att of paper1.attachments) {
    console.log(`  - [${att.category}] (${att.fileType}) ${att.title}`);
  }
  const hasPeerReview = paper1.attachments.some(
    (a) => a.category === 'peer_review' && a.url.includes('MOESM7_ESM.pdf')
  );
  const hasSourceData = paper1.attachments.some(
    (a) => a.category === 'source_data' && a.url.includes('MOESM8_ESM.xlsx')
  );
  const hasSiPdf = paper1.attachments.some(
    (a) => a.category === 'supplementary' && a.url.includes('MOESM1_ESM.pdf')
  );
  const hasReporting = paper1.attachments.some(
    (a) => a.category === 'reporting_summary' && a.url.includes('MOESM6_ESM.pdf')
  );
  const hasMedia = paper1.attachments.some((a) => a.category === 'media');
  if (!hasPeerReview || !hasSourceData || !hasSiPdf || !hasReporting || !hasMedia) {
    throw new Error('Missing expected attachment categories from Nature Communications test paper');
  }

  console.log('Database accessions found:', paper1.accessions.map((a) => `${a.database}:${a.accession}`).join(', '));
  const accIds = new Set(paper1.accessions.map((a) => a.accession));
  if (!accIds.has('EMPIAR-12081') || !accIds.has('EMD-48285') || !accIds.has('9MI8') || !accIds.has('4DQY')) {
    throw new Error('Missing expected database accessions (EMPIAR-12081, EMD-48285, 9MI8, 4DQY)');
  }

  console.log('=== v0.4 Nature Paper References Extraction Test ===');
  const refs = paper1.references || [];
  const introCitedRefs = refs.filter((r) => r.citedInIntro);
  console.log(`Extracted references: ${refs.length} total, ${introCitedRefs.length} cited in intro`);
  if (refs.length < 20) {
    throw new Error(`Expected >= 20 references from Nature paper, got ${refs.length}`);
  }
  if (introCitedRefs.length < 2) {
    throw new Error(`Expected >= 2 intro-cited references, got ${introCitedRefs.length}`);
  }
  if (!refs[0].title || !refs[0].year) {
    throw new Error(`Expected title and year on first reference, got: ${JSON.stringify(refs[0])}`);
  }
}

console.log('\n=== v0.3 Real PDF (Peer Review) & XLSX (Source Data) Binary Parsing Tests ===');
const tmpAttPath = path.resolve('scripts/.tmp-attachments.mjs');
await esbuild.build({
  entryPoints: ['src/lib/attachments.ts'],
  bundle: true,
  outfile: tmpAttPath,
  format: 'esm',
  platform: 'node',
  packages: 'external',
  target: ['node22'],
});

try {
  const {
    configurePdfWorkerSrc,
    parsePdfBuffer,
    parseSpreadsheetBuffer,
  } = await import(pathToFileURL(tmpAttPath).href);

  if (fs.existsSync('/tmp/test_peer_review.pdf')) {
    configurePdfWorkerSrc(
      pathToFileURL(path.resolve('node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs')).href
    );
    const pdfBuf = fs.readFileSync('/tmp/test_peer_review.pdf');
    const pdfParsed = await parsePdfBuffer(
      pdfBuf.buffer.slice(pdfBuf.byteOffset, pdfBuf.byteOffset + pdfBuf.byteLength)
    );
    console.log(
      `Peer Review PDF parsed: ${pdfParsed.pageCount} pages, ${pdfParsed.extractedText.length} chars`
    );
    if (pdfParsed.pageCount < 1 || !/reviewer|parp1/i.test(pdfParsed.extractedText)) {
      throw new Error('Failed to extract meaningful text from real Peer Review PDF');
    }
  }

  if (fs.existsSync('/tmp/test_source_data.xlsx')) {
    const xlsxBuf = fs.readFileSync('/tmp/test_source_data.xlsx');
    const xlsxParsed = parseSpreadsheetBuffer(
      xlsxBuf.buffer.slice(xlsxBuf.byteOffset, xlsxBuf.byteOffset + xlsxBuf.byteLength),
      'Source Data.xlsx'
    );
    console.log(
      'Source Data XLSX sheets:',
      xlsxParsed.sheets.map((s) => `${s.name}(${s.totalRows}x${s.totalCols})`).join(', ')
    );
    if (xlsxParsed.sheets.length !== 8 || !xlsxParsed.sheets.some((s) => s.name === 'Fig 1e')) {
      throw new Error('Expected 8 sheets including Fig 1e in real Source Data XLSX');
    }
  }
} finally {
  fs.rmSync(tmpAttPath, { force: true });
}

console.log('\n=== v0.4 PubMed Literature, BioRender Cartoon SVG & PPTX Generation Tests ===');
const tmpLitPath = path.resolve('scripts/.tmp-literature.mjs');
const tmpDiagPath = path.resolve('scripts/.tmp-diagram.mjs');
const tmpPptPath = path.resolve('scripts/.tmp-ppt.mjs');

await esbuild.build({
  entryPoints: ['src/lib/literature.ts'],
  bundle: true,
  outfile: tmpLitPath,
  format: 'esm',
  platform: 'node',
  packages: 'external',
  target: ['node22'],
});

await esbuild.build({
  entryPoints: ['src/lib/diagram.ts'],
  bundle: true,
  outfile: tmpDiagPath,
  format: 'esm',
  platform: 'node',
  packages: 'external',
  target: ['node22'],
});

await esbuild.build({
  entryPoints: ['src/lib/ppt.ts'],
  bundle: true,
  outfile: tmpPptPath,
  format: 'esm',
  platform: 'node',
  packages: 'external',
  target: ['node22'],
});

try {
  const { buildPubMedQueryFromPaper, parsePubMedXmlArticles } = await import(
    pathToFileURL(tmpLitPath).href
  );
  const { renderMechanismCartoonSvg } = await import(pathToFileURL(tmpDiagPath).href);
  const { buildPptxBinary } = await import(pathToFileURL(tmpPptPath).href);
  const { default: JSZip } = await import('jszip');

  // 1) Test PubMed query builder & XML parser
  const q = buildPubMedQueryFromPaper({
    title: 'Structural basis of PARP1 allosteric activation during chromatin remodeling',
    abstractText: '',
    cacheKey: 'doi:10.1038/test',
    url: 'https://example.org',
    hostname: 'nature.com',
    publisher: 'Nature',
    journal: 'Nature Communications',
    doi: '10.1038/test',
    authors: [],
    publishedDate: '2026',
    paragraphs: [],
    figures: [],
    attachments: [],
    accessions: [],
    dataAvailabilityText: '',
    codeAvailabilityText: '',
    peerReviewHtmlText: '',
    references: [],
    extractedAt: Date.now(),
  });
  console.log('PubMed query built:', q);
  if (!/PARP1/i.test(q)) {
    throw new Error(`Expected PARP1 in PubMed query, got: ${q}`);
  }

  const sampleXml = `<?xml version="1.0"?>
  <PubmedArticleSet>
    <PubmedArticle>
      <MedlineCitation>
        <PMID Version="1">38123456</PMID>
        <Article>
          <Journal><ISOAbbreviation>Nat Struct Mol Biol</ISOAbbreviation><JournalIssue><PubDate><Year>2024</Year></PubDate></JournalIssue></Journal>
          <ArticleTitle>PARP1 bridging activates DNA damage repair.</ArticleTitle>
          <Abstract><AbstractText>Single-molecule cryo-EM reveals PARP1 domain coupling on nucleosomes.</AbstractText></Abstract>
          <AuthorList><Author><LastName>Zhang</LastName><Initials>Y</Initials></Author><Author><LastName>Li</LastName><Initials>M</Initials></Author></AuthorList>
        </Article>
      </MedlineCitation>
      <PubmedData><ArticleIdList><ArticleId IdType="doi">10.1038/s41594-024-0001-x</ArticleId></ArticleIdList></PubmedData>
    </PubmedArticle>
    <PubmedArticle>
      <MedlineCitation>
        <PMID Version="1">37654321</PMID>
        <Article>
          <Journal><Title>Molecular Cell</Title><JournalIssue><PubDate><Year>2023</Year></PubDate></JournalIssue></Journal>
          <ArticleTitle>Allosteric inhibitors trap PARP1 on chromatin breaks.</ArticleTitle>
          <Abstract><AbstractText>HPF1 cooperates with PARP1 to direct serine ADP-ribosylation.</AbstractText></Abstract>
          <AuthorList><Author><LastName>Smith</LastName><Initials>J</Initials></Author></AuthorList>
        </Article>
      </MedlineCitation>
    </PubmedArticle>
  </PubmedArticleSet>`;

  const parsedLit = parsePubMedXmlArticles(sampleXml);
  console.log('Parsed PubMed XML articles:', parsedLit.length, '| first DOI:', parsedLit[0]?.doi);
  if (
    parsedLit.length !== 2 ||
    parsedLit[0].pmid !== '38123456' ||
    parsedLit[0].doi !== '10.1038/s41594-024-0001-x' ||
    parsedLit[0].authors !== 'Zhang Y et al.' ||
    parsedLit[1].year !== '2023'
  ) {
    throw new Error(`PubMed XML parsing failed: ${JSON.stringify(parsedLit)}`);
  }

  // 2) Test BioRender-style SVG cartoon engine (background_hypothesis & final_working_model)
  const bgCartoonSpec = {
    diagramKind: 'background_hypothesis',
    title: '背景科学问题：DNA损伤传感器如何精准切换底物',
    subtitle: 'Known vs. Unknown Gap',
    stages: [
      {
        stepNumber: 1,
        title: '细胞膜刺激信号',
        subtitle: 'Extracellular Cue',
        glyph: 'cell_membrane',
        keyEntities: ['ROS', 'DSB'],
        outcomeBadge: '损伤触发',
      },
      {
        stepNumber: 2,
        title: '双螺旋损伤位点识别',
        subtitle: 'DNA Lesion',
        glyph: 'gene_dna',
        keyEntities: ['PARP1', 'Nucleosome'],
        outcomeBadge: '复合物招募',
      },
      {
        stepNumber: 3,
        title: '未解分子开关机制',
        subtitle: 'Unknown Switch',
        glyph: 'protein_complex',
        keyEntities: ['HPF1', 'NAD+'],
        outcomeBadge: '待解假说',
      },
    ],
    bottomTakeaway: '既往研究缺乏高分辨动态构象证据来解释别构切换规律。',
  };

  const finalModelSpec = {
    diagramKind: 'final_working_model',
    title: 'Working Model: PARP1-HPF1 别构激活全景模型',
    subtitle: 'Cryo-EM + Biochemical Validation',
    stages: [
      {
        stepNumber: 1,
        title: '受体与膜信号传导',
        subtitle: 'Signal Input',
        glyph: 'receptor_channel',
        keyEntities: ['ATR', 'ATM'],
        outcomeBadge: '级联启动',
      },
      {
        stepNumber: 2,
        title: '线粒体氧化应激耦合',
        subtitle: 'Mitochondria',
        glyph: 'mitochondria',
        keyEntities: ['ATP', 'NAD+'],
        outcomeBadge: '代谢供能',
      },
      {
        stepNumber: 3,
        title: '核内复合物稳态闭环',
        subtitle: 'Nuclear Repair Loop',
        glyph: 'pathway_arrow_cycle',
        keyEntities: ['PARP1', 'HPF1'],
        outcomeBadge: '精准修复',
      },
    ],
    bottomTakeaway: '揭示别构域重排直接决定 Serine ADP-核糖基化催化效率。',
  };

  const svg1 = renderMechanismCartoonSvg(bgCartoonSpec, 'navy');
  const svg2 = renderMechanismCartoonSvg(finalModelSpec, 'emerald');
  if (
    !svg1.startsWith('<svg') ||
    !svg1.includes('STAGE 3') ||
    !svg2.includes('Working Model') ||
    !svg2.includes('核心要点')
  ) {
    throw new Error('Mechanism cartoon SVG rendering verification failed');
  }
  console.log(`Mechanism cartoon SVGs generated cleanly (${svg1.length} + ${svg2.length} chars)`);

  // 3) Test full 7-slide PPTX build & unzip XML + speaker notes verification
  const tinyPngDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  const testDeck = {
    deckTitle: 'PARP1 染色质修复全机制汇报',
    subtitle: 'Nature Communications 2026 测试演示文稿',
    theme: 'navy',
    generatedAt: Date.now(),
    relatedLiterature: parsedLit,
    slides: [
      {
        slideId: 's1',
        slideIndex: 1,
        kind: 'cover',
        sectionTag: '组会汇报',
        actionTitle: 'PARP1 与核小体相互作用的结构生物学新机制',
        subtitle: 'Nature Communications · 2026',
        bullets: ['核心亮点：捕捉关键别构中间态构象'],
        speakerNotes: '第一页演讲备注：欢迎大家参加本次组会文献汇报。',
      },
      {
        slideId: 's2',
        slideIndex: 2,
        kind: 'background_literature',
        sectionTag: '研究背景',
        actionTitle: '领域进展与核心文献脉络梳理',
        bullets: ['现有研究缺乏高分辨动态构象机制'],
        literaturePoints: [
          {
            point: '单分子与冷冻电镜揭示核小体耦合',
            evidenceSummary: 'PARP1 多结构域协同识别损伤位点',
            citationLabel: '[LIT-1] Nat Struct Mol Biol (2024)',
          },
        ],
        highlightCallout: '前期结构数据缺失构成了本文突破口',
        speakerNotes: '第二页演讲备注：这一页回顾了背景文献与核心空白。',
      },
      {
        slideId: 's3',
        slideIndex: 3,
        kind: 'background_cartoon',
        sectionTag: '背景机制',
        actionTitle: '科学假设与待解机制卡通模式图',
        bullets: ['上游信号引出核心假设'],
        diagramSpec: bgCartoonSpec,
        speakerNotes: '第三页演讲备注：通过卡通示意图展示本文的科学假设。',
      },
      {
        slideId: 's4',
        slideIndex: 4,
        kind: 'main_figure',
        sectionTag: '主图 · Fig. 1',
        actionTitle: 'Fig. 1 揭示核小体结合前后构象重排',
        bullets: ['冷冻电镜分辨率达 3.1 Å', '突变体彻底阻断催化活性的显著下降'],
        figureId: 'Fig1',
        figureLabel: 'Fig. 1',
        figureDataUrl: tinyPngDataUrl,
        highlightCallout: '高清主图结论准确可靠',
        speakerNotes: '第四页演讲备注：主图 Fig. 1 展示了核心结构证据。',
      },
      {
        slideId: 's5',
        slideIndex: 5,
        kind: 'supp_figure',
        sectionTag: '关键附图 · Extended Data Fig. 2',
        actionTitle: 'Extended Data Fig. 2 阴性对照排除非特异性结合',
        bullets: ['验证纯化复合物均一性'],
        figureId: 'ext-2',
        figureLabel: 'Extended Data Fig. 2',
        figureDataUrl: tinyPngDataUrl,
        highlightCallout: '附图质量控制支撑主图严谨性',
        speakerNotes: '第五页演讲备注：这是高频引用的重要补充附图对照实验。',
      },
      {
        slideId: 's6',
        slideIndex: 6,
        kind: 'working_model_cartoon',
        sectionTag: 'Working Model',
        actionTitle: '本研究确立的最终分子作用机制模式图',
        bullets: ['形成完整因果闭环'],
        diagramSpec: finalModelSpec,
        speakerNotes: '第六页演讲备注：最后用 Working Model 串联全文机制链条。',
      },
      {
        slideId: 's7',
        slideIndex: 7,
        kind: 'limitations_future',
        sectionTag: '总结展望',
        actionTitle: '研究局限性与组会答辩 Q&A 建议',
        bullets: ['后续需补充体内细胞系模型功能验证'],
        highlightCallout: '可延展至肿瘤合成致死靶向策略优化',
        speakerNotes: '第七页演讲备注：汇报结束，欢迎老师和同学提问交流！',
      },
    ],
  };

  const pptxBytes = await buildPptxBinary(testDeck);
  if (!(pptxBytes instanceof Uint8Array) || pptxBytes.byteLength < 5000) {
    throw new Error(`Unexpected PPTX byte size: ${pptxBytes?.byteLength}`);
  }

  const zip = await JSZip.loadAsync(pptxBytes);
  const slideFiles = Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f));
  const noteFiles = Object.keys(zip.files).filter((f) =>
    /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(f)
  );
  console.log(
    `Generated valid .pptx (${pptxBytes.byteLength} bytes): ${slideFiles.length} slides, ${noteFiles.length} speaker note files`
  );

  if (slideFiles.length !== 7 || noteFiles.length !== 7) {
    throw new Error(`Expected 7 slides and 7 notesSlides in .pptx zip, got ${slideFiles.length}/${noteFiles.length}`);
  }

  const slide4Xml = await zip.file('ppt/slides/slide4.xml').async('string');
  const note7Xml = await zip.file('ppt/notesSlides/notesSlide7.xml').async('string');
  if (!slide4Xml.includes('Fig. 1 揭示核小体结合前后构象重排')) {
    throw new Error('Slide 4 XML missing expected Chinese action title');
  }
  if (!note7Xml.includes('第七页演讲备注：汇报结束')) {
    throw new Error('NotesSlide 7 XML missing expected Chinese speaker notes');
  }
} finally {
  fs.rmSync(tmpLitPath, { force: true });
  fs.rmSync(tmpDiagPath, { force: true });
  fs.rmSync(tmpPptPath, { force: true });
}

console.log('\n=== v0.4 Locate Fallback, Page Translate, 42-Lang Translate, IF/Sci-Hub & Citation Graph Tests ===');
const tmpTrPath = path.resolve('scripts/.tmp-translate.mjs');
const tmpPgTrPath = path.resolve('scripts/.tmp-pagetrans.mjs');
const tmpHlPath = path.resolve('scripts/.tmp-highlighter.mjs');
const tmpMetricsPath = path.resolve('scripts/.tmp-metrics.mjs');
const tmpCgPath = path.resolve('scripts/.tmp-cgraph.mjs');

for (const [entry, out] of [
  ['src/lib/translate.ts', tmpTrPath],
  ['src/content/pageTranslator.ts', tmpPgTrPath],
  ['src/content/highlighter.ts', tmpHlPath],
  ['src/lib/metrics.ts', tmpMetricsPath],
  ['src/lib/citationGraph.ts', tmpCgPath],
]) {
  await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    outfile: out,
    format: 'esm',
    platform: 'node',
    packages: 'external',
    target: ['node22'],
  });
}

try {
  // 1. Translation languages & response parsers
  const { TRANSLATE_LANGUAGES, parseGoogleSingleResponse, parseGoogleBatchResponse } = await import(
    pathToFileURL(tmpTrPath).href
  );
  if (TRANSLATE_LANGUAGES.length < 40) {
    throw new Error(`Expected >= 40 translation languages, got ${TRANSLATE_LANGUAGES.length}`);
  }
  const singleRes = parseGoogleSingleResponse([
    [
      ['绑定', 'bind'],
      ['蛋白', ' protein'],
    ],
    [['verb', ['结合', '连接', '约束']]],
    'en',
  ]);
  if (singleRes.translatedText !== '绑定蛋白' || singleRes.detectedSourceLang !== 'en' || !singleRes.dictEntries?.length) {
    throw new Error(`Unexpected parseGoogleSingleResponse result: ${JSON.stringify(singleRes)}`);
  }
  const batchRes = parseGoogleBatchResponse(
    [
      ['你好世界', 'en'],
      ['牛磺酸转运蛋白', 'en'],
    ],
    2
  );
  if (batchRes[0] !== '你好世界' || batchRes[1] !== '牛磺酸转运蛋白') {
    throw new Error(`Unexpected parseGoogleBatchResponse result: ${JSON.stringify(batchRes)}`);
  }
  console.log(`Translate tests passed: ${TRANSLATE_LANGUAGES.length} languages, single+dict & batch parsers OK`);

  // 2. Lossless page translator (bilingual + replace) in JSDOM
  const { applyPageTranslation, restorePageTranslation, getPageTranslationState } = await import(
    pathToFileURL(tmpPgTrPath).href
  );
  const domTr = new JSDOM(`
    <html><body><article>
      <h1>Taurine Transporter Structure</h1>
      <p data-paper-mentor-pid="p1">We resolved the <mark class="pm-user-highlight pm-hl-yellow" data-hl-id="h1">cryo-EM structure</mark> of TauT.</p>
      <pre><code>const x = 1;</code></pre>
    </article></body></html>
  `);
  const docTr = domTr.window.document;
  const origParaHtml = docTr.querySelector('p').innerHTML;
  const mockBatch = async (texts, lang) => texts.map((t) => `[${lang}] ${t}`);

  await applyPageTranslation(docTr, 'zh-CN', 'bilingual', mockBatch);
  if (!getPageTranslationState().active || docTr.querySelectorAll('.pm-trans-block').length !== 2) {
    throw new Error('Bilingual mode should insert 2 .pm-trans-block elements (skipping <pre><code>)');
  }
  if (!docTr.querySelector('mark.pm-user-highlight[data-hl-id="h1"]')) {
    throw new Error('Bilingual mode must preserve existing user highlight <mark>');
  }
  restorePageTranslation(docTr);
  if (docTr.querySelectorAll('.pm-trans-block').length !== 0 || getPageTranslationState().active) {
    throw new Error('Restore after bilingual mode failed');
  }

  await applyPageTranslation(docTr, 'ja', 'replace', mockBatch);
  if (!docTr.querySelector('p').textContent.startsWith('[ja]')) {
    throw new Error('Replace mode should replace text content with translated text');
  }
  restorePageTranslation(docTr);
  if (docTr.querySelector('p').innerHTML !== origParaHtml) {
    throw new Error('Restore after replace mode did not restore exact original HTML including <mark>');
  }
  console.log('Page translator JSDOM tests passed: bilingual + replace lossless restore OK');

  // 3. locateHighlightInDom text-quote fallback (without <mark>)
  const { locateHighlightInDom } = await import(pathToFileURL(tmpHlPath).href);
  const domLoc = new JSDOM(`
    <html><body><article>
      <p data-paper-mentor-pid="p-intro">Background context about transporters.</p>
      <p data-paper-mentor-pid="p-res">These findings reveal a conserved substrate-binding pocket in TauT across mammals.</p>
    </article></body></html>
  `);
  const locRes = locateHighlightInDom(domLoc.window.document, {
    highlightId: 'missing-id',
    exact: 'conserved substrate-binding pocket',
    prefix: 'findings reveal a ',
    suffix: ' in TauT',
    paragraphId: 'p-res',
  });
  if (!locRes.element || locRes.method !== 'text_quote' || !locRes.element.textContent.includes('TauT')) {
    throw new Error(`Expected text_quote locate hit on p-res, got ${JSON.stringify(locRes.method)}`);
  }
  console.log('locateHighlightInDom fallback test passed: method =', locRes.method);

  // 4. Curated Journal IF lookup & Sci-Hub URL builder
  const { lookupCuratedJournal, buildSciHubUrl, SCI_HUB_MIRRORS } = await import(
    pathToFileURL(tmpMetricsPath).href
  );
  const natCom = lookupCuratedJournal('Nature Communications');
  if (!natCom || natCom.jcr !== 'Q1' || natCom.if <= 10) {
    throw new Error(`Expected Nature Communications Q1 IF > 10, got ${JSON.stringify(natCom)}`);
  }
  const sciUrl = buildSciHubUrl('https://doi.org/10.1038/s41467-026-69375-3', 'https://sci-hub.se/');
  if (sciUrl !== 'https://sci-hub.se/10.1038/s41467-026-69375-3' || SCI_HUB_MIRRORS.length < 3) {
    throw new Error(`Unexpected Sci-Hub URL: ${sciUrl}`);
  }
  console.log(`Metrics & Sci-Hub tests passed: Nat Commun IF=${natCom.if} (${natCom.jcr}/${natCom.cas}), url=${sciUrl}`);

  // 5. Citation neural graph layout math
  const { computeNeuralGraphLayout } = await import(pathToFileURL(tmpCgPath).href);
  const mockGraph = {
    centerId: 'W0',
    nodes: [
      { id: 'W0', title: 'Center Paper', url: 'https://doi.org/10.1/0', citedByCount: 12, role: 'center' },
      { id: 'R1', title: 'Ref 1', year: '2021', url: 'https://doi.org/10.1/r1', citedByCount: 450, role: 'reference' },
      { id: 'R2', title: 'Ref 2', year: '2020', url: 'https://doi.org/10.1/r2', citedByCount: 80, role: 'reference' },
      { id: 'C1', title: 'Cite 1', year: '2026', url: 'https://doi.org/10.1/c1', citedByCount: 3, role: 'citation' },
    ],
    edges: [
      { source: 'W0', target: 'R1' },
      { source: 'W0', target: 'R2' },
      { source: 'C1', target: 'W0' },
      { source: 'R1', target: 'R2' },
    ],
    totalReferences: 2,
    totalCitations: 1,
    sourcesUsed: ['OpenAlex'],
    fetchedAt: Date.now(),
  };
  const layout = computeNeuralGraphLayout(mockGraph, 760, 440);
  if (layout.nodes.length !== 4 || layout.edges.length !== 4) {
    throw new Error(`Unexpected layout counts: ${layout.nodes.length}/${layout.edges.length}`);
  }
  for (const n of layout.nodes) {
    if (!Number.isFinite(n.x) || !Number.isFinite(n.y) || n.x < 0 || n.x > 760 || n.y < 0 || n.y > 440) {
      throw new Error(`Out-of-bounds node layout: ${JSON.stringify(n)}`);
    }
  }
  console.log('Citation neural graph layout test passed: 4 nodes, 4 edges (incl. cross-citation)');
} finally {
  fs.rmSync(tmpTrPath, { force: true });
  fs.rmSync(tmpPgTrPath, { force: true });
  fs.rmSync(tmpHlPath, { force: true });
  fs.rmSync(tmpMetricsPath, { force: true });
  fs.rmSync(tmpCgPath, { force: true });
}

console.log('\nALL v0.4 COMPLETE TESTS (PPTX, LOCATE, PDF, TRANSLATE, IF, SCI-HUB, CITATION GRAPH) PASSED!');

console.log('\n=== v0.5 Citation Export, Abbrev Lookup, Methods Breakdown & Dynamic All-Figure PPT Tests ===');
const tmpCiteExpPath = path.resolve('scripts/.tmp-citeexp.mjs');
const tmpMethodsPath = path.resolve('scripts/.tmp-methods.mjs');
const tmpTr5Path = path.resolve('scripts/.tmp-translate-v5.mjs');
const tmpPpt5Path = path.resolve('scripts/.tmp-ppt-v5.mjs');
const tmpAuthor5Path = path.resolve('scripts/.tmp-author-v5.mjs');

for (const [entry, out] of [
  ['src/lib/citationExport.ts', tmpCiteExpPath],
  ['src/lib/methods.ts', tmpMethodsPath],
  ['src/lib/translate.ts', tmpTr5Path],
  ['src/lib/ppt.ts', tmpPpt5Path],
  ['src/lib/authorProfile.ts', tmpAuthor5Path],
]) {
  await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    outfile: out,
    format: 'esm',
    platform: 'node',
    packages: 'external',
    target: ['node22'],
  });
}

try {
  // 1. EndNote (.ris) & Zotero (.bib) citation export
  const { buildRisCitation, buildBibtexCitation } = await import(pathToFileURL(tmpCiteExpPath).href);
  const samplePaper = {
    cacheKey: 'doi:10.1038/s41467-026-69375-3',
    url: 'https://www.nature.com/articles/s41467-026-69375-3',
    hostname: 'www.nature.com',
    publisher: 'Nature Portfolio',
    journal: 'Nature Communications',
    title: 'PARP1-HPF1 structure and dynamics on nicked DNA',
    doi: '10.1038/s41467-026-69375-3',
    authors: ['Sverzhinsky, Aleksandr', 'Xue, Huijun'],
    publishedDate: '2026-03-10',
    abstractText: 'Structural analysis of PARP1-HPF1.',
    paragraphs: [],
    figures: [],
    attachments: [],
    accessions: [],
    dataAvailabilityText: '',
    codeAvailabilityText: '',
    peerReviewHtmlText: '',
    references: [],
    extractedAt: Date.now(),
  };
  const ris = buildRisCitation(samplePaper);
  const bib = buildBibtexCitation(samplePaper);
  if (!ris.includes('TY  - JOUR') || !ris.includes('DO  - 10.1038/s41467-026-69375-3') || !ris.includes('ER  - ')) {
    throw new Error(`Invalid RIS citation output:\n${ris}`);
  }
  if (!bib.startsWith('@article{') || !bib.includes('doi = {10.1038/s41467-026-69375-3}')) {
    throw new Error(`Invalid BibTeX output:\n${bib}`);
  }
  console.log('EndNote RIS & Zotero BibTeX tests passed');

  // 2. Bio abbreviation context expansion
  const { findAbbreviationExpansionInText } = await import(pathToFileURL(tmpTr5Path).href);
  const exp = findAbbreviationExpansionInText(
    'PARP1',
    'We studied poly(ADP-ribose) polymerase 1 (PARP1) dynamics on damaged chromatin.'
  );
  if (!exp || !exp.includes('poly(ADP-ribose) polymerase 1')) {
    throw new Error(`Expected PARP1 expansion, got: ${exp}`);
  }
  console.log('Abbreviation lookup test passed: PARP1 =', exp);

  // 3. Methods breakdown JSON parser, data availability hyperlinks, reagent product URLs & BOM CSV export
  const {
    buildAccessionUrl,
    buildReagentProductUrl,
    parseMethodsBreakdownResponse,
    exportReagentsToCsv,
  } = await import(pathToFileURL(tmpMethodsPath).href);

  if (buildAccessionUrl('PDB', '9MI8') !== 'https://www.rcsb.org/structure/9MI8') {
    throw new Error('PDB accession URL mismatch');
  }
  if (buildAccessionUrl('EMDB', 'EMD-48285') !== 'https://www.ebi.ac.uk/emdb/EMD-48285') {
    throw new Error('EMDB accession URL mismatch');
  }
  const abcamUrl = buildReagentProductUrl('Anti-PARP1', 'Abcam ab191217');
  const addgeneUrl = buildReagentProductUrl('pET28a-PARP1', 'Addgene #12345');
  const inHouseUrl = buildReagentProductUrl('HPF1', '实验室重组纯化');
  if (!abcamUrl?.includes('abcam.com') || addgeneUrl !== 'https://www.addgene.org/12345/' || inHouseUrl !== null) {
    throw new Error(`Unexpected reagent URLs: abcam=${abcamUrl}, addgene=${addgeneUrl}, inHouse=${inHouseUrl}`);
  }

  const parsedMethods = parseMethodsBreakdownResponse(
    `\`\`\`json
  {
    "summary": "采用冷冻电镜与体外活性实验解析复合物。",
    "dataAvailability": [
      { "database": "EMDB", "accession": "EMD-48285", "description": "PARP1 NTD/DNA 电镜密度图", "url": "" }
    ],
    "reagents": [
      { "category": "抗体", "name": "Anti-PARP1", "sourceOrCatalog": "Abcam ab191217", "usage": "WB 1:1000" },
      { "category": "蛋白/酶", "name": "PARP1 WT", "sourceOrCatalog": "重组纯化", "usage": "100 nM" }
    ],
    "instrumentsAndSoftware": [
      { "name": "Titan Krios", "versionOrModel": "300 kV", "purpose": "冷冻电镜数据采集" }
    ],
    "sopSteps": [
      { "moduleName": "复合物组装", "steps": ["冰上孵育 30 min"], "keyParameters": ["4 °C", "30 min"], "pitfalls": "避免反复冻融" }
    ]
  }
  \`\`\``,
    [{ database: 'PDB', accession: '9MI8', url: 'https://www.rcsb.org/structure/9MI8' }]
  );
  const csv = exportReagentsToCsv(parsedMethods);
  if (
    !csv.startsWith('\uFEFF') ||
    !csv.includes('PARP1 WT') ||
    !csv.includes('abcam.com') ||
    parsedMethods.sopSteps.length !== 1 ||
    (parsedMethods.dataAvailability?.length || 0) !== 2 ||
    !parsedMethods.dataAvailability?.some((d) => d.accession === '9MI8')
  ) {
    throw new Error('Methods breakdown parser, accession merge, reagent link, or CSV export failed');
  }
  console.log('Methods breakdown, data availability links, reagent URLs & CSV export tests passed');

  // 4. Dynamic ordered figure sequence (main -> linked supp -> next main -> unlinked supp)
  const { buildOrderedFigureSequence, buildPptxBinary } = await import(pathToFileURL(tmpPpt5Path).href);
  const orderedSeq = buildOrderedFigureSequence(
    [
      { id: 'Fig1', label: 'Fig. 1', number: '1', title: 'Fig 1', caption: 'c1', thumbUrl: '', highResUrl: '', referencingParagraphIds: [] },
      { id: 'Fig2', label: 'Fig. 2', number: '2', title: 'Fig 2', caption: 'c2', thumbUrl: '', highResUrl: '', referencingParagraphIds: [] },
    ],
    [
      { id: 'S2', label: 'Supplementary Fig. 2', caption: 's2', sourceTitle: 'SI', mentionCount: 2, linkedMainFigureLabel: 'Fig. 1' },
      { id: 'S3', label: 'Supplementary Fig. 3', caption: 's3', sourceTitle: 'SI', mentionCount: 1 },
      { id: 'S1', label: 'Extended Data Fig. 1', caption: 's1', sourceTitle: 'HTML', mentionCount: 3, linkedMainFigureLabel: 'Fig. 2' },
    ]
  );
  const seqIds = orderedSeq.map((x) => x.id).join(',');
  if (seqIds !== 'Fig1,S2,Fig2,S1,S3') {
    throw new Error(`Expected ordered sequence Fig1,S2,Fig2,S1,S3, got ${seqIds}`);
  }
  console.log('Ordered figure sequence test passed:', seqIds);

  // 5. Dynamic v0.5 PPTX template (cover -> author_background -> paper_overview -> main_figure -> supp_figure -> closing_qa)
  const { generateAuthorMonogramSvgDataUrl } = await import(pathToFileURL(tmpAuthor5Path).href);
  const v5Deck = {
    deckTitle: 'PARP1-HPF1 v0.5 Test Deck',
    subtitle: 'Dynamic 6-slide test',
    theme: 'navy',
    generatedAt: Date.now(),
    relatedLiterature: [],
    slides: [
      { slideId: '1', slideIndex: 1, kind: 'cover', sectionTag: 'Nature Commun', actionTitle: 'PARP1-HPF1 Test', subtitle: '中文副标题', bullets: ['DOI: 10.1038/test'], speakerNotes: '第1页开场白' },
      {
        slideId: '2',
        slideIndex: 2,
        kind: 'author_background',
        sectionTag: '背景介绍 · 通讯作者简介',
        actionTitle: '通讯作者：John Jumper',
        bullets: ['结构生物学专家'],
        authorProfile: {
          name: 'John Jumper',
          affiliation: 'Google DeepMind',
          hIndex: 42,
          citedByCount: 53000,
          researchTopics: ['Protein Structure'],
          bioHighlights: ['AlphaFold 团队核心通讯作者'],
          profileLinks: [{ label: 'ORCID', url: 'https://orcid.org/0000-0001-6169-6580' }],
          photoDataUrl: generateAuthorMonogramSvgDataUrl('John Jumper'),
        },
        speakerNotes: '第2页通讯作者介绍备注',
      },
      {
        slideId: '3',
        slideIndex: 3,
        kind: 'paper_overview',
        sectionTag: '内容总览',
        actionTitle: '研究进展、结论、方法与局限',
        bullets: [],
        overviewQuadrants: {
          progress: ['进展A'],
          conclusions: ['结论B'],
          methods: ['冷冻电镜C'],
          limitations: ['局限D'],
        },
        speakerNotes: '第3页四象限总览备注',
      },
      { slideId: '4', slideIndex: 4, kind: 'main_figure', sectionTag: '主图 Fig. 1', actionTitle: 'Fig. 1 揭示复合物组装', figureId: 'Fig1', figureLabel: 'Fig. 1', bullets: ['a: 构象重排'], speakerNotes: '第4页主图讲稿' },
      { slideId: '5', slideIndex: 5, kind: 'supp_figure', sectionTag: '附图 S1', actionTitle: 'Supplementary Fig. 1 质控验证', figureId: 'S1', figureLabel: 'Supplementary Fig. 1', bullets: ['b: FSC 曲线'], speakerNotes: '第5页附图讲稿' },
      { slideId: '6', slideIndex: 6, kind: 'closing_qa', sectionTag: '致谢与交流', actionTitle: '感谢聆听 · 欢迎提问', subtitle: 'DOI: 10.1038/test', bullets: ['问题1：生理相关性？'], speakerNotes: '第6页致谢收尾备注' },
    ],
  };

  const v5Bytes = await buildPptxBinary(v5Deck);
  const JSZipMod = (await import('jszip')).default;
  const v5Zip = await JSZipMod.loadAsync(v5Bytes);
  const v5Slides = Object.keys(v5Zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f));
  const v5Notes = Object.keys(v5Zip.files).filter((f) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(f));
  if (v5Slides.length !== 6 || v5Notes.length !== 6) {
    throw new Error(`Expected 6 v0.5 slides & 6 notesSlides, got ${v5Slides.length}/${v5Notes.length}`);
  }
  const s2Xml = await v5Zip.file('ppt/slides/slide2.xml').async('string');
  const s6Xml = await v5Zip.file('ppt/slides/slide6.xml').async('string');
  if (!s2Xml.includes('John Jumper') || !s6Xml.includes('THANK YOU')) {
    throw new Error('v0.5 author_background or closing_qa slide XML missing expected content');
  }
  console.log(`v0.5 dynamic PPTX test passed (${v5Bytes.byteLength} bytes): 6 slides, 6 notesSlides`);
} finally {
  fs.rmSync(tmpCiteExpPath, { force: true });
  fs.rmSync(tmpMethodsPath, { force: true });
  fs.rmSync(tmpTr5Path, { force: true });
  fs.rmSync(tmpPpt5Path, { force: true });
  fs.rmSync(tmpAuthor5Path, { force: true });
}

/* ==================== v0.5 Cloudflare Worker Proxy & Hosted LLM Helpers ==================== */
console.log('\n--- v0.5 Hosted Proxy & Multi-Model Routing Tests ---');
const { createWorkerHandler, resolveUpstreamConfig, stripImagePartsForTextModel } = await import(
  '../proxy/cloudflare-worker/worker.js'
);

// 1. Multi-model routing + graceful DeepSeek fallback
const rDefault = resolveUpstreamConfig('deepseek-chat', { DEEPSEEK_API_KEY: 'ds-key' });
if (rDefault.provider !== 'deepseek' || rDefault.model !== 'deepseek-chat') {
  throw new Error('Expected default deepseek-chat route');
}
const rReasoner = resolveUpstreamConfig('deepseek-reasoner', { DEEPSEEK_API_KEY: 'ds-key' });
if (rReasoner.provider !== 'deepseek' || rReasoner.model !== 'deepseek-reasoner') {
  throw new Error('Expected deepseek-reasoner route');
}
const rGeminiFallback = resolveUpstreamConfig('gemini-2.5-flash', { DEEPSEEK_API_KEY: 'ds-key' });
if (rGeminiFallback.provider !== 'deepseek') {
  throw new Error('Expected gemini request without GEMINI_API_KEY to fall back to deepseek');
}
const rGeminiDirect = resolveUpstreamConfig('gemini-2.5-flash', {
  DEEPSEEK_API_KEY: 'ds-key',
  GEMINI_API_KEY: 'gm-key',
});
if (rGeminiDirect.provider !== 'gemini' || !rGeminiDirect.supportsVision) {
  throw new Error('Expected gemini route with vision enabled when GEMINI_API_KEY is set');
}
const rClaudeOR = resolveUpstreamConfig('claude-3.7-sonnet', {
  DEEPSEEK_API_KEY: 'ds-key',
  OPENROUTER_API_KEY: 'or-key',
});
if (rClaudeOR.provider !== 'openrouter' || rClaudeOR.model !== 'anthropic/claude-3.7-sonnet') {
  throw new Error('Expected Claude request to route through OpenRouter');
}
const stripped = stripImagePartsForTextModel([
  {
    role: 'user',
    content: [
      { type: 'text', text: 'Analyze Fig. 1' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } },
    ],
  },
]);
if (typeof stripped[0].content !== 'string' || !stripped[0].content.includes('Analyze Fig. 1')) {
  throw new Error('stripImagePartsForTextModel failed to flatten multimodal message');
}

// 2. Worker handler: health, ping bypass, same-paper dedup, 3-paper limit, 402, license bypass
const memStore = new Map();
let upstreamCalls = 0;
const mockFetch = async () => {
  upstreamCalls++;
  return new Response('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n', {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
};
const workerEnv = {
  DEEPSEEK_API_KEY: 'sk-test-secret',
  BETA_PASSCODES: 'PM2026,LAB-VIP',
  FREE_PAPER_LIMIT: '3',
  DAILY_MAX_REQUESTS: '50',
};
const handler = createWorkerHandler({ fetchFn: mockFetch, memoryStore: memStore });

const healthResp = await handler.fetch(new Request('https://proxy.test/v1/health'), workerEnv);
const healthJson = await healthResp.json();
if (!healthJson.ok || !healthJson.providers.deepseek || healthJson.providers.gemini) {
  throw new Error('Unexpected /v1/health payload: ' + JSON.stringify(healthJson));
}

const sendChat = (paperKey, extraHeaders = {}, model = 'deepseek-chat') =>
  handler.fetch(
    new Request('https://proxy.test/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-PM-Client-Id': 'pm-user-1',
        'X-PM-Paper-Key': paperKey,
        ...extraHeaders,
      },
      body: JSON.stringify({ model, stream: true, messages: [{ role: 'user', content: 'hi' }] }),
    }),
    workerEnv
  );

// Ping should not consume a paper slot
const pingResp = await sendChat('doi:ping-only', { 'X-PM-Task': 'ping' });
if (pingResp.status !== 200 || pingResp.headers.get('X-PM-Papers-Used') !== '0') {
  throw new Error('Ping request should not consume free paper quota');
}

// 3 requests on the SAME paper count as 1 paper
for (let i = 0; i < 3; i++) {
  const r = await sendChat('doi:10.1038/paper-1');
  if (r.status !== 200 || r.headers.get('X-PM-Papers-Used') !== '1') {
    throw new Error(`Expected paper-1 dedup to stay at 1 used, got ${r.headers.get('X-PM-Papers-Used')}`);
  }
}

// Papers 2 and 3 allowed
const r2 = await sendChat('doi:10.1038/paper-2');
const r3 = await sendChat('doi:10.1038/paper-3');
if (r2.status !== 200 || r3.status !== 200 || r3.headers.get('X-PM-Papers-Remaining') !== '0') {
  throw new Error('Expected papers 2 and 3 to succeed and leave 0 remaining');
}

// Paper 4 blocked with HTTP 402 TRIAL_EXHAUSTED
const r4 = await sendChat('doi:10.1038/paper-4');
const r4Body = await r4.json();
if (r4.status !== 402 || r4Body?.error?.code !== 'TRIAL_EXHAUSTED') {
  throw new Error(`Expected 402 TRIAL_EXHAUSTED on 4th paper, got ${r4.status} ${JSON.stringify(r4Body)}`);
}

// Paper 4 with valid beta passcode succeeds
const r4Licensed = await sendChat('doi:10.1038/paper-4', { 'X-PM-License-Code': 'PM2026' });
if (r4Licensed.status !== 200 || r4Licensed.headers.get('X-PM-Tier') !== 'licensed') {
  throw new Error('Expected valid beta passcode to bypass 3-paper limit');
}

// Quota endpoint reflects licensed state
const quotaResp = await handler.fetch(
  new Request('https://proxy.test/v1/quota', {
    headers: { 'X-PM-Client-Id': 'pm-user-1', 'X-PM-License-Code': 'PM2026' },
  }),
  workerEnv
);
const quotaJson = await quotaResp.json();
if (!quotaJson.licenseValid || quotaJson.papersUsed !== 3) {
  throw new Error('Unexpected /v1/quota response: ' + JSON.stringify(quotaJson));
}

// 3. src/lib/llm.ts hosted helper functions
const tmpLlmTestPath = path.join(process.cwd(), 'scripts', '.tmp-llm-test.mjs');
try {
  await esbuild.build({
    entryPoints: ['src/lib/llm.ts'],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: tmpLlmTestPath,
  });
  const { buildHostedHeaders, parseProxyErrorMessage } = await import(
    pathToFileURL(tmpLlmTestPath).href + `?t=${Date.now()}`
  );
  const hdrs = buildHostedHeaders(
    {
      provider: 'deepseek',
      apiKey: '',
      baseUrl: '',
      model: 'deepseek-chat',
      enableVision: false,
      visionProvider: 'qwen_vl',
      visionApiKey: '',
      visionBaseUrl: '',
      visionModel: '',
      clientInstallId: 'pm-test-uuid',
      licenseCode: 'PM2026',
    },
    'doi:10.1038/abc',
    'ping'
  );
  if (
    hdrs['X-PM-Client-Id'] !== 'pm-test-uuid' ||
    hdrs['X-PM-Paper-Key'] !== 'doi:10.1038/abc' ||
    hdrs['X-PM-License-Code'] !== 'PM2026' ||
    hdrs['X-PM-Task'] !== 'ping'
  ) {
    throw new Error('buildHostedHeaders mismatch: ' + JSON.stringify(hdrs));
  }
  const msg402 = parseProxyErrorMessage(402, JSON.stringify({ error: { code: 'TRIAL_EXHAUSTED' } }));
  if (!msg402.includes('3 篇')) {
    throw new Error('parseProxyErrorMessage 402 missing Chinese quota hint: ' + msg402);
  }
  console.log(`v0.5 proxy & llm helper tests passed (upstream mock calls=${upstreamCalls})`);
} finally {
  fs.rmSync(tmpLlmTestPath, { force: true });
}

// 4. Storage quota safety & manifest permissions check
const manifestJson = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public', 'manifest.json'), 'utf8'));
if (!Array.isArray(manifestJson.permissions) || !manifestJson.permissions.includes('unlimitedStorage')) {
  throw new Error('manifest.json missing unlimitedStorage permission');
}
if (manifestJson.permissions.includes('microphone')) {
  throw new Error('manifest.json must NOT contain microphone permission');
}

const tmpStorageTestPath = path.join(process.cwd(), 'scripts', '.tmp-storage-test.mjs');
try {
  await esbuild.build({
    entryPoints: ['src/lib/storage.ts'],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: tmpStorageTestPath,
    define: { __PM_DEFAULT_PROXY_URL__: JSON.stringify('') },
  });
  const { stripHeavyImagesFromCache } = await import(
    pathToFileURL(tmpStorageTestPath).href + `?t=${Date.now()}`
  );
  const bigDataUrl = 'data:image/png;base64,' + 'A'.repeat(210_000);
  const smallDataUrl = 'data:image/jpeg;base64,' + 'B'.repeat(5_000);
  const sampleCache = {
    cacheKey: 'doi:10.1038/quota-test',
    title: 'Quota Test',
    doi: '10.1038/quota-test',
    url: 'https://www.nature.com/articles/quota-test',
    updatedAt: Date.now(),
    paragraphs: {},
    figures: {},
    chatHistory: [],
    pptDeck: {
      theme: 'navy',
      generatedAt: Date.now(),
      paperTitle: 'Quota Test',
      journal: 'Nature',
      doi: '10.1038/quota-test',
      slides: [
        {
          slideId: 's1',
          slideIndex: 1,
          kind: 'supp_figure',
          sectionTag: '附图 S1',
          actionTitle: 'Heavy Slide',
          bullets: ['Point 1'],
          speakerNotes: 'Notes stay intact',
          figureImageUrl: 'https://example.com/figS1.png',
          figureDataUrl: bigDataUrl,
        },
        {
          slideId: 's2',
          slideIndex: 2,
          kind: 'supp_figure',
          sectionTag: '附图 S2',
          actionTitle: 'Small Slide',
          bullets: ['Point 2'],
          speakerNotes: 'Small notes',
          figureImageUrl: 'https://example.com/figS2.png',
          figureDataUrl: smallDataUrl,
        },
      ],
    },
  };
  const compacted = stripHeavyImagesFromCache(sampleCache);
  if (compacted.pptDeck.slides[0].figureDataUrl !== undefined) {
    throw new Error('Expected oversized figureDataUrl (>200k chars) to be stripped');
  }
  if (
    compacted.pptDeck.slides[0].figureImageUrl !== 'https://example.com/figS1.png' ||
    compacted.pptDeck.slides[0].speakerNotes !== 'Notes stay intact' ||
    compacted.pptDeck.slides[0].actionTitle !== 'Heavy Slide'
  ) {
    throw new Error('stripHeavyImagesFromCache dropped non-image slide metadata');
  }
  if (compacted.pptDeck.slides[1].figureDataUrl !== smallDataUrl) {
    throw new Error('Expected small figureDataUrl to be preserved');
  }
  console.log('v0.5 storage quota safety & manifest unlimitedStorage tests passed');
} finally {
  fs.rmSync(tmpStorageTestPath, { force: true });
}

// 5. References helpers & v0.5 layout/dedup assertions
const spHtml = fs.readFileSync(path.join(process.cwd(), 'public', 'sidepanel.html'), 'utf8');
for (const reqId of [
  'id="btn-toggle-topbar"',
  'id="topbar-compact-bar"',
  'id="workspace-drag-handle"',
  'id="btn-batch-translate-paragraphs"',
  'id="references-section"',
  'id="ref-search-input"',
  'id="btn-ref-batch-translate"',
  'id="btn-ref-fullscreen"',
]) {
  if (!spHtml.includes(reqId)) {
    throw new Error(`sidepanel.html missing expected element ${reqId}`);
  }
}
if (spHtml.includes('id="accessions-card"')) {
  throw new Error('sidepanel.html still contains duplicated #accessions-card in attachments tab');
}

const tmpRefsTestPath = path.join(process.cwd(), 'scripts', '.tmp-refs-test.mjs');
try {
  await esbuild.build({
    entryPoints: ['src/lib/references.ts'],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: tmpRefsTestPath,
  });
  const {
    buildReferenceExternalUrl,
    reconstructOpenAlexAbstract,
    findCitingSentencesInPaper,
  } = await import(pathToFileURL(tmpRefsTestPath).href + `?t=${Date.now()}`);

  if (buildReferenceExternalUrl({ index: 1, refId: 'r1', rawText: 'x', title: 'T', url: 'https://nature.com/a', doi: '10.1038/x', citedInIntro: true }) !== 'https://nature.com/a') {
    throw new Error('Expected explicit URL priority');
  }
  if (buildReferenceExternalUrl({ index: 2, refId: 'r2', rawText: 'x', title: 'T', doi: '10.1038/s41467-026-69375-3', citedInIntro: false }) !== 'https://doi.org/10.1038/s41467-026-69375-3') {
    throw new Error('Expected DOI URL priority');
  }
  if (buildReferenceExternalUrl({ index: 3, refId: 'r3', rawText: 'x', title: 'T', pmid: '12345678', citedInIntro: false }) !== 'https://pubmed.ncbi.nlm.nih.gov/12345678/') {
    throw new Error('Expected PubMed URL priority');
  }
  if (!buildReferenceExternalUrl({ index: 4, refId: 'r4', rawText: 'Fallback Paper Title', title: 'PARP1 HPF1', citedInIntro: false }).includes('scholar.google.com/scholar?q=PARP1')) {
    throw new Error('Expected Google Scholar fallback URL');
  }

  const rebuilt = reconstructOpenAlexAbstract({ PARP1: [0], binds: [1], nicked: [2], DNA: [3], rapidly: [4] });
  if (rebuilt !== 'PARP1 binds nicked DNA rapidly') {
    throw new Error('reconstructOpenAlexAbstract mismatch: ' + rebuilt);
  }

  const syntheticPaper = {
    paragraphs: [
      {
        id: 'p1',
        index: 1,
        sectionTitle: 'Introduction',
        sectionCategory: 'intro',
        text: 'PARP1 is a key DNA damage sensor across eukaryotes. HPF1 forms a joint active site with PARP1 to enable serine ADP-ribosylation9,10,11. Earlier cryo-EM studies revealed partial dynamics [15].',
        referencedFigures: [],
      },
    ],
  };
  const cites10 = findCitingSentencesInPaper(syntheticPaper, 10, 3);
  const cites15 = findCitingSentencesInPaper(syntheticPaper, 15, 3);
  if (cites10.length !== 1 || !cites10[0].includes('HPF1 forms a joint active site')) {
    throw new Error('findCitingSentencesInPaper failed Nature superscript match: ' + JSON.stringify(cites10));
  }
  if (cites15.length !== 1 || !cites15[0].includes('Earlier cryo-EM studies')) {
    throw new Error('findCitingSentencesInPaper failed bracket match: ' + JSON.stringify(cites15));
  }
  console.log('v0.5 references helpers & collapsible/dedup layout tests passed');
} finally {
  fs.rmSync(tmpRefsTestPath, { force: true });
}

// 6. v0.6 Multi-discipline publishers, metrics DB, UI controls & download page checks
const tmpV6Path = path.join(process.cwd(), 'scripts', '.tmp-v6-test.mjs');
try {
  await esbuild.build({
    entryPoints: ['src/content/parsers.ts'],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: tmpV6Path,
  });
  const { detectPublisher } = await import(pathToFileURL(tmpV6Path).href + `?t=${Date.now()}`);
  const expectedPubs = [
    ['pubs.acs.org', 'ACS Publications'],
    ['pubs.rsc.org', 'Royal Society of Chemistry'],
    ['www.nejm.org', 'NEJM'],
    ['www.thelancet.com', 'The Lancet'],
    ['ieeexplore.ieee.org', 'IEEE Xplore'],
    ['journals.aps.org', 'APS Physics'],
    ['journals.plos.org', 'PLOS'],
    ['www.jbc.org', 'JBC (ASBMB)'],
  ];
  for (const [host, label] of expectedPubs) {
    const actual = detectPublisher(host);
    if (actual !== label) {
      throw new Error(`detectPublisher(${host}) expected "${label}", got "${actual}"`);
    }
  }
} finally {
  fs.rmSync(tmpV6Path, { force: true });
}

const tmpV6MetricsPath = path.join(process.cwd(), 'scripts', '.tmp-v6-metrics.mjs');
try {
  await esbuild.build({
    entryPoints: ['src/lib/metrics.ts'],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: tmpV6MetricsPath,
  });
  const { lookupCuratedJournal } = await import(
    pathToFileURL(tmpV6MetricsPath).href + `?t=${Date.now()}`
  );
  for (const j of ['JACS', 'New England Journal of Medicine', 'Physical Review Letters']) {
    if (!lookupCuratedJournal(j)) {
      throw new Error(`lookupCuratedJournal missing expected journal: ${j}`);
    }
  }
} finally {
  fs.rmSync(tmpV6MetricsPath, { force: true });
}

const spHtmlV6 = fs.readFileSync(path.join(process.cwd(), 'public', 'sidepanel.html'), 'utf8');
for (const reqId of [
  'id="btn-ref-search-go"',
  'id="btn-clear-all-ai-cache"',
  'id="btn-open-renewal"',
  'id="btn-open-feedback"',
]) {
  if (!spHtmlV6.includes(reqId)) {
    throw new Error(`sidepanel.html missing v0.6 element ${reqId}`);
  }
}
const docsHtml = fs.readFileSync(path.join(process.cwd(), 'docs', 'index.html'), 'utf8');
if (!docsHtml.includes('PaperMentor-v0.7.0-chrome.zip')) {
  throw new Error('docs/index.html missing direct download link to PaperMentor-v0.7.0-chrome.zip');
}
if (!spHtmlV6.includes('class="ref-sticky-top"')) {
  throw new Error('sidepanel.html missing .ref-sticky-top wrapper for pinned references search bar');
}
const spCssV6 = fs.readFileSync(path.join(process.cwd(), 'public', 'sidepanel.css'), 'utf8');
if (!/\.ref-list\s*\{[^}]*overflow-y:\s*auto/s.test(spCssV6)) {
  throw new Error('sidepanel.css .ref-list missing independent overflow-y: auto scrollbar');
}
console.log('v0.6 multi-discipline publishers, metrics DB, settings controls & download page tests passed');

// 7. v0.7 ENW export, Zotero connector child notes & payload, Socratic Q&A, deduplicated HTML & locked figure CSS
const tmpV7CitePath = path.join(process.cwd(), 'scripts', '.tmp-v7-cite.mjs');
const tmpV7ZoteroPath = path.join(process.cwd(), 'scripts', '.tmp-v7-zotero.mjs');
const tmpV7SocPath = path.join(process.cwd(), 'scripts', '.tmp-v7-soc.mjs');
try {
  await esbuild.build({
    entryPoints: ['src/lib/citationExport.ts'],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: tmpV7CitePath,
  });
  await esbuild.build({
    entryPoints: ['src/lib/zoteroConnector.ts'],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: tmpV7ZoteroPath,
  });
  await esbuild.build({
    entryPoints: ['src/lib/socratic.ts'],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: tmpV7SocPath,
  });

  const { buildEnwCitation } = await import(pathToFileURL(tmpV7CitePath).href + `?t=${Date.now()}`);
  const { buildZoteroChildNotesHtml, buildZoteroSaveItemsPayload } = await import(
    pathToFileURL(tmpV7ZoteroPath).href + `?t=${Date.now()}`
  );
  const { buildSocraticQaMessages, parseSocraticQaResponse } = await import(
    pathToFileURL(tmpV7SocPath).href + `?t=${Date.now()}`
  );

  const v7Paper = {
    cacheKey: 'doi:10.1038/v7-test',
    url: 'https://www.nature.com/articles/v7-test',
    hostname: 'www.nature.com',
    publisher: 'Nature Portfolio',
    journal: 'Nature Communications',
    title: 'PARP1-HPF1 v7 Study',
    doi: '10.1038/v7-test',
    authors: ['Sverzhinsky, Aleksandr', 'Huijun Xue'],
    publishedDate: '2026-03-01',
    abstractText: 'Test abstract about PARP1-HPF1 dynamics.',
    paragraphs: [
      { id: 'p1', index: 1, sectionTitle: 'Introduction', sectionCategory: 'intro', text: 'PARP1 binds nicked DNA.', referencedFigures: ['Fig. 1'] },
      { id: 'p2', index: 2, sectionTitle: 'Methods', sectionCategory: 'methods', text: 'Cryo-EM grid preparation.', referencedFigures: [] },
    ],
    figures: [
      { id: 'Fig1', label: 'Fig. 1', number: '1', title: 'Assembly', caption: 'Panel a shows complex.', thumbUrl: '', highResUrl: '', referencingParagraphIds: ['p1'] },
    ],
    attachments: [],
    accessions: [{ database: 'PDB', accession: '9MI8', url: 'https://www.rcsb.org/structure/9MI8', context: 'Model' }],
    dataAvailabilityText: 'PDB 9MI8',
    codeAvailabilityText: '',
    peerReviewHtmlText: '',
    references: [],
    extractedAt: Date.now(),
  };

  const enw = buildEnwCitation(v7Paper, 'https://example.com/oa.pdf');
  if (
    !enw.includes('%0 Journal Article') ||
    !enw.includes('%T PARP1-HPF1 v7 Study') ||
    !enw.includes('%R 10.1038/v7-test') ||
    !enw.includes('%J Nature Communications') ||
    !enw.includes('%> https://example.com/oa.pdf')
  ) {
    throw new Error('buildEnwCitation missing expected fields:\n' + enw);
  }

  const v7Cache = {
    cacheKey: v7Paper.cacheKey,
    title: v7Paper.title,
    doi: v7Paper.doi,
    url: v7Paper.url,
    updatedAt: Date.now(),
    overviewMarkdown: '## 总结\n本文揭示了核心组装机制。',
    paragraphs: {
      p1: { paragraphId: 'p1', role: '背景', plainExplanation: '说明背景', logicChain: 'A->B', keyTerms: [], takeaway: '记住要点' },
    },
    figures: { Fig1: '### Panel a\n展示复合物结构。' },
    chatHistory: [],
    socraticQaByFocus: {
      figures: {
        focus: 'figures',
        generatedAt: Date.now(),
        items: [{ id: 's1', tag: '对照严谨性', question: '为何加 EB47？', socraticHint: '看 Fig. 1e 对照', suggestedAnswer: '用于稳定构象。', relatedRef: 'Fig. 1e' }],
      },
    },
  };

  const v7Notes = buildZoteroChildNotesHtml(
    v7Paper,
    v7Cache,
    [{ id: 'h1', cacheKey: v7Paper.cacheKey, startOffset: 0, endOffset: 5, exact: 'PARP1', prefix: '', suffix: '', color: 'yellow', note: '关键蛋白', createdAt: 1, updatedAt: 1 }],
    ['overview', 'paragraphs', 'figures', 'methods', 'socratic', 'annotations']
  );
  if (v7Notes.length !== 6) {
    throw new Error(`Expected 6 Zotero child notes (all modules), got ${v7Notes.length}`);
  }
  const zPayload = buildZoteroSaveItemsPayload(v7Paper, {
    sessionID: 'pm-test',
    oaPdfUrl: 'https://example.com/oa.pdf',
    notes: v7Notes,
  });
  if (
    zPayload.items[0].itemType !== 'journalArticle' ||
    zPayload.items[0].creators.length !== 2 ||
    zPayload.items[0].creators[0].lastName !== 'Sverzhinsky' ||
    zPayload.items[0].attachments.length !== 1 ||
    zPayload.items[0].notes.length !== 6
  ) {
    throw new Error('buildZoteroSaveItemsPayload mismatch: ' + JSON.stringify(zPayload));
  }

  const socMsgs = buildSocraticQaMessages(v7Paper, v7Cache, 'figures');
  if (socMsgs.length !== 2 || !socMsgs[1].content.includes('Panel a shows complex')) {
    throw new Error('buildSocraticQaMessages missing figure context');
  }
  const parsedSoc = parseSocraticQaResponse(
    '```json\n{"items":[{"tag":"替代解释","question":"是否有其他构象解释？","socraticHint":"回看 2D 分类","suggestedAnswer":"作者补充了倾斜采集。","relatedRef":"Fig. 1f"}]}\n```'
  );
  if (parsedSoc.length !== 1 || parsedSoc[0].tag !== '替代解释') {
    throw new Error('parseSocraticQaResponse failed: ' + JSON.stringify(parsedSoc));
  }

  const spHtmlV7 = fs.readFileSync(path.join(process.cwd(), 'public', 'sidepanel.html'), 'utf8');
  for (const reqId of [
    'id="zotero-toast-bar"',
    'id="btn-voice-sub-socratic"',
    'id="btn-run-socratic"',
    'id="btn-export-ppt-script"',
    'id="btn-export-zotero-notes"',
    'id="export-module-checks"',
  ]) {
    if (!spHtmlV7.includes(reqId)) {
      throw new Error(`sidepanel.html missing v0.7 element ${reqId}`);
    }
  }
  for (const removedId of ['id="btn-run-lab-meeting"', 'id="btn-send-chat"']) {
    if (spHtmlV7.includes(removedId)) {
      throw new Error(`sidepanel.html still contains redundant v0.6 element ${removedId}`);
    }
  }
  const spCssV7 = fs.readFileSync(path.join(process.cwd(), 'public', 'sidepanel.css'), 'utf8');
  if (!/\.fig-explain-scroll\s*\{[^}]*overflow-y:\s*auto/s.test(spCssV7)) {
    throw new Error('sidepanel.css .fig-explain-scroll missing overflow-y: auto');
  }
  const docsHtmlV7 = fs.readFileSync(path.join(process.cwd(), 'docs', 'index.html'), 'utf8');
  if (!docsHtmlV7.includes('PaperMentor-v0.7.0-chrome.zip')) {
    throw new Error('docs/index.html missing v0.7.0 download link');
  }
  console.log('v0.7 ENW, Zotero child notes/payload, Socratic Q&A, deduplicated export & locked figure tests passed');
} finally {
  fs.rmSync(tmpV7CitePath, { force: true });
  fs.rmSync(tmpV7ZoteroPath, { force: true });
  fs.rmSync(tmpV7SocPath, { force: true });
}

// 8. v0.7 refinements: Word (.doc) export, Figure zoom/resize & Socratic spacing
const tmpV7WordPath = path.join(process.cwd(), 'scripts', '.tmp-v7-word.mjs');
try {
  await esbuild.build({
    entryPoints: ['src/lib/wordExport.ts'],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: tmpV7WordPath,
  });
  const { buildFullReportWordHtml, buildPptScriptWordHtml } = await import(
    pathToFileURL(tmpV7WordPath).href + `?t=${Date.now()}`
  );
  const wPaper = {
    cacheKey: 'doi:10.1038/word-test',
    url: 'https://www.nature.com/articles/word-test',
    hostname: 'www.nature.com',
    publisher: 'Nature Portfolio',
    journal: 'Nature Communications',
    title: 'Word Export Test Paper',
    doi: '10.1038/word-test',
    authors: ['Alice Smith'],
    publishedDate: '2026-04-01',
    abstractText: 'Abstract text here.',
    paragraphs: [],
    figures: [],
    attachments: [],
    accessions: [],
    dataAvailabilityText: '',
    codeAvailabilityText: '',
    peerReviewHtmlText: '',
    references: [],
    extractedAt: Date.now(),
  };
  const wCache = {
    cacheKey: wPaper.cacheKey,
    title: wPaper.title,
    doi: wPaper.doi,
    url: wPaper.url,
    updatedAt: Date.now(),
    overviewMarkdown: '## 总结\nWord 报告测试。',
    paragraphs: {},
    figures: {},
    chatHistory: [],
    methodsBreakdown: {
      generatedAt: Date.now(),
      summary: 'Test method summary',
      reagents: [{ category: '蛋白', name: 'PARP1', sourceOrCatalog: 'Sigma P123', usage: '100 nM' }],
      instrumentsAndSoftware: [],
      sopSteps: [],
    },
  };
  const reportDoc = buildFullReportWordHtml(wPaper, wCache, [], ['overview', 'methods']);
  if (
    !reportDoc.includes('urn:schemas-microsoft-com:office:word') ||
    !reportDoc.includes('Word 报告测试') ||
    !reportDoc.includes('Sigma P123')
  ) {
    throw new Error('buildFullReportWordHtml missing expected Word namespace or content');
  }
  const scriptDoc = buildPptScriptWordHtml(wPaper, {
    theme: 'navy',
    generatedAt: Date.now(),
    paperTitle: wPaper.title,
    journal: wPaper.journal,
    doi: wPaper.doi,
    relatedLiterature: [],
    slides: [
      {
        slideId: 's1',
        slideIndex: 1,
        kind: 'cover',
        sectionTag: '封面',
        actionTitle: 'PARP1 动态机制',
        bullets: ['要点A'],
        speakerNotes: '大家好，今天汇报 PARP1。',
      },
    ],
  });
  if (!scriptDoc.includes('urn:schemas-microsoft-com:office:word') || !scriptDoc.includes('大家好，今天汇报 PARP1')) {
    throw new Error('buildPptScriptWordHtml missing expected speaker notes');
  }

  const spHtmlRef = fs.readFileSync(path.join(process.cwd(), 'public', 'sidepanel.html'), 'utf8');
  for (const tok of ['id="btn-export-ppt-script-word"', 'id="btn-download-word"', 'socratic-action-bar']) {
    if (!spHtmlRef.includes(tok)) {
      throw new Error(`sidepanel.html missing v0.7 refinement token: ${tok}`);
    }
  }
  const spCssRef = fs.readFileSync(path.join(process.cwd(), 'public', 'sidepanel.css'), 'utf8');
  for (const tok of ['.mt-8', '.fig-resize-handle', '.fig-hd-img.fit-mode', '.socratic-action-bar']) {
    if (!spCssRef.includes(tok)) {
      throw new Error(`sidepanel.css missing v0.7 refinement selector: ${tok}`);
    }
  }
  console.log('v0.7 Word (.doc) export, Figure zoom/resize & Socratic spacing tests passed');
} finally {
  fs.rmSync(tmpV7WordPath, { force: true });
}

// 9. v0.7 hotfix: hosted_trial credential guard regression tests
const tmpV7LlmPath = path.join(process.cwd(), 'scripts', '.tmp-v7-llm.mjs');
try {
  await esbuild.build({
    entryPoints: ['src/lib/llm.ts'],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: tmpV7LlmPath,
  });
  const { hasAiCredentials } = await import(pathToFileURL(tmpV7LlmPath).href + `?t=${Date.now()}`);
  const cases = [
    { authMode: 'hosted_trial', hostedProxyUrl: 'https://proxy.example.workers.dev', apiKey: '', expect: true, name: 'hosted_trial with proxyUrl & empty apiKey' },
    { authMode: 'hosted_trial', hostedProxyUrl: '   ', apiKey: 'sk-ignored', expect: false, name: 'hosted_trial with empty proxyUrl' },
    { authMode: 'byok', hostedProxyUrl: 'https://proxy.example.workers.dev', apiKey: 'sk-123456', expect: true, name: 'byok with apiKey' },
    { authMode: 'byok', hostedProxyUrl: 'https://proxy.example.workers.dev', apiKey: '   ', expect: false, name: 'byok with empty apiKey' },
  ];
  for (const c of cases) {
    const got = hasAiCredentials(c);
    if (got !== c.expect) {
      throw new Error(`hasAiCredentials(${c.name}) expected ${c.expect}, got ${got}`);
    }
  }
  const spSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'sidepanel', 'index.ts'), 'utf8');
  if (spSrc.includes('if (!currentSettings.apiKey.trim())')) {
    throw new Error('Found legacy !currentSettings.apiKey.trim() guard in src/sidepanel/index.ts');
  }
  if (!spSrc.includes('hasAiCredentials(currentSettings)')) {
    throw new Error('src/sidepanel/index.ts must use hasAiCredentials(currentSettings)');
  }
  console.log('v0.7 hasAiCredentials & hosted_trial guard regression tests passed');
} finally {
  fs.rmSync(tmpV7LlmPath, { force: true });
}

// 10. v0.7 Zotero Connector v3 probe/fallback & Typography module tests
const tmpV7ZotPath = path.join(process.cwd(), 'scripts', '.tmp-v7-zot.mjs');
const tmpV7StorePath = path.join(process.cwd(), 'scripts', '.tmp-v7-store.mjs');
try {
  await esbuild.build({
    entryPoints: ['src/lib/zoteroConnector.ts'],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: tmpV7ZotPath,
  });
  await esbuild.build({
    entryPoints: ['src/lib/storage.ts'],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: tmpV7StorePath,
  });
  const { probeZoteroDesktop } = await import(pathToFileURL(tmpV7ZotPath).href + `?t=${Date.now()}`);
  const { normalizeTypographySettings } = await import(pathToFileURL(tmpV7StorePath).href + `?t=${Date.now()}`);

  // Typography clamping & fallbacks
  const tLow = normalizeTypographySettings({ uiFontScale: 0.5, uiFontFamily: 'invalid', uiLineHeight: 'bad' });
  if (tLow.uiFontScale !== 0.85 || tLow.uiFontFamily !== 'sans' || tLow.uiLineHeight !== 'normal') {
    throw new Error(`Unexpected low clamp result: ${JSON.stringify(tLow)}`);
  }
  const tHigh = normalizeTypographySettings({ uiFontScale: 2.0, uiFontFamily: 'serif', uiLineHeight: 'relaxed' });
  if (tHigh.uiFontScale !== 1.5 || tHigh.uiFontFamily !== 'serif' || tHigh.uiLineHeight !== 'relaxed') {
    throw new Error(`Unexpected high clamp result: ${JSON.stringify(tHigh)}`);
  }
  const tDefault = normalizeTypographySettings({});
  if (tDefault.uiFontScale !== 1.05 || tDefault.uiFontFamily !== 'sans' || tDefault.uiLineHeight !== 'normal') {
    throw new Error(`Unexpected default typography: ${JSON.stringify(tDefault)}`);
  }

  // Zotero probe sends POST + X-Zotero-Connector-API-Version: 3 and falls back to GET / localhost
  const origFetch = globalThis.fetch;
  const seenCalls = [];
  try {
    globalThis.fetch = async (url, init) => {
      seenCalls.push({ url: String(url), method: init?.method, headers: init?.headers || {}, credentials: init?.credentials });
      if (String(url).startsWith('http://127.0.0.1:23119')) {
        throw new Error('ECONNREFUSED');
      }
      if (String(url) === 'http://localhost:23119/connector/ping' && init?.method === 'POST') {
        return new Response('', { status: 405 });
      }
      if (String(url) === 'http://localhost:23119/connector/ping' && init?.method === 'GET') {
        return new Response('<html>Zotero is running</html>', {
          status: 200,
          headers: { 'X-Zotero-Version': '7.0.30' },
        });
      }
      return new Response('', { status: 404 });
    };
    const pRes = await probeZoteroDesktop(500);
    if (!pRes.ok || pRes.baseUrl !== 'http://localhost:23119/connector' || pRes.version !== '7.0.30') {
      throw new Error(`Unexpected probeZoteroDesktop fallback result: ${JSON.stringify(pRes)}`);
    }
    const firstCall = seenCalls[0];
    if (
      firstCall.method !== 'POST' ||
      firstCall.headers['X-Zotero-Connector-API-Version'] !== '3' ||
      firstCall.credentials !== 'omit'
    ) {
      throw new Error(`First Zotero probe must be POST with API-Version: 3 & credentials omit: ${JSON.stringify(firstCall)}`);
    }
    const getLocalCall = seenCalls.find((c) => c.url.includes('localhost') && c.method === 'GET');
    if (!getLocalCall || getLocalCall.headers['X-Zotero-Connector-API-Version'] !== '3') {
      throw new Error('GET fallback to localhost must include X-Zotero-Connector-API-Version: 3');
    }
  } finally {
    globalThis.fetch = origFetch;
  }

  // Manifest permission & security invariants
  const manifestObj = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public', 'manifest.json'), 'utf8'));
  const hp = manifestObj.host_permissions || [];
  if (!hp.includes('http://127.0.0.1/*') || !hp.includes('http://localhost/*')) {
    throw new Error(`manifest.json missing explicit localhost host_permissions: ${JSON.stringify(hp)}`);
  }
  if ((manifestObj.permissions || []).includes('microphone')) {
    throw new Error('manifest.json must NOT contain microphone permission');
  }
  if (!(manifestObj.permissions || []).includes('unlimitedStorage')) {
    throw new Error('manifest.json must keep unlimitedStorage permission');
  }

  // UI token checks
  const htmlNow = fs.readFileSync(path.join(process.cwd(), 'public', 'sidepanel.html'), 'utf8');
  for (const tok of ['id="cfg-font-scale-range"', 'id="cfg-font-family"', 'id="cfg-line-height"', 'id="btn-test-zotero"', 'id="cfg-font-preview"']) {
    if (!htmlNow.includes(tok)) {
      throw new Error(`sidepanel.html missing v0.7 typography/Zotero token: ${tok}`);
    }
  }
  const cssNow = fs.readFileSync(path.join(process.cwd(), 'public', 'sidepanel.css'), 'utf8');
  for (const tok of ['--pm-font-scale', '--pm-font-family', '--pm-line-height', '.font-preset-btn', '.font-preview-box']) {
    if (!cssNow.includes(tok)) {
      throw new Error(`sidepanel.css missing v0.7 typography token: ${tok}`);
    }
  }
  console.log('v0.7 Zotero Connector v3 fallback, manifest permissions & Typography tests passed');
} finally {
  fs.rmSync(tmpV7ZotPath, { force: true });
  fs.rmSync(tmpV7StorePath, { force: true });
}

console.log('\nALL v0.7 TESTS PASSED!');

