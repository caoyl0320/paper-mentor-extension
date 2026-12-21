import { ExtractedPaper } from '../types/paper';

function extractYear(publishedDate?: string): string {
  const m = String(publishedDate || '').match(/\b(19|20)\d{2}\b/);
  return m ? m[0] : '';
}

function sanitizeFileSlug(raw: string): string {
  return (raw || 'paper')
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5\-_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'paper';
}

/**
 * Generates standard RIS citation format natively importable by EndNote and Zotero.
 */
export function buildRisCitation(paper: ExtractedPaper): string {
  const lines: string[] = ['TY  - JOUR'];
  if (paper.title) lines.push(`TI  - ${paper.title.trim()}`);
  for (const author of paper.authors || []) {
    if (author.trim()) lines.push(`AU  - ${author.trim()}`);
  }
  if (paper.journal) lines.push(`JO  - ${paper.journal.trim()}`);
  const year = extractYear(paper.publishedDate);
  if (year) lines.push(`PY  - ${year}`);
  if (paper.doi) lines.push(`DO  - ${paper.doi.trim()}`);
  if (paper.url) lines.push(`UR  - ${paper.url.trim()}`);
  if (paper.abstractText) {
    lines.push(`AB  - ${paper.abstractText.replace(/\s+/g, ' ').trim().slice(0, 2000)}`);
  }
  lines.push('ER  - ');
  return lines.join('\r\n') + '\r\n';
}

/**
 * Generates standard BibTeX entry natively importable by Zotero, JabRef, and Overleaf.
 */
export function buildBibtexCitation(paper: ExtractedPaper): string {
  const year = extractYear(paper.publishedDate) || String(new Date().getFullYear());
  const firstAuthorToken =
    (paper.authors?.[0] || 'paper')
      .split(/[,\s]+/)
      .filter(Boolean)[0]
      ?.replace(/[^a-zA-Z0-9]/g, '') || 'paper';
  const titleToken =
    (paper.title || 'study')
      .split(/\W+/)
      .find((w) => w.length >= 4) || 'study';
  const citeKey = `${firstAuthorToken}${year}${titleToken}`;

  const esc = (s: string) => s.replace(/([{}])/g, '\\$1').replace(/\s+/g, ' ').trim();
  const fields: string[] = [];
  if (paper.title) fields.push(`  title = {${esc(paper.title)}}`);
  if (paper.authors?.length) fields.push(`  author = {${paper.authors.map(esc).join(' and ')}}`);
  if (paper.journal) fields.push(`  journal = {${esc(paper.journal)}}`);
  fields.push(`  year = {${year}}`);
  if (paper.doi) fields.push(`  doi = {${paper.doi.trim()}}`);
  if (paper.url) fields.push(`  url = {${paper.url.trim()}}`);

  return `@article{${citeKey},\n${fields.join(',\n')}\n}\n`;
}

export function downloadCitationFile(content: string, baseTitle: string, ext: 'ris' | 'bib') {
  const mime =
    ext === 'ris'
      ? 'application/x-research-info-systems;charset=utf-8'
      : 'application/x-bibtex;charset=utf-8';
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${sanitizeFileSlug(baseTitle)}.${ext}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}
