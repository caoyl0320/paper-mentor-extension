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

console.log('\nALL PARSER TESTS PASSED!');
