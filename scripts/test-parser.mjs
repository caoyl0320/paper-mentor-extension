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

console.log('\nALL v0.3 PARSER, VOICE LOCATOR, HIGHLIGHTER & ATTACHMENT TESTS PASSED!');


