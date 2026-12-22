import {
  ExtractedPaper,
  PaperAnalysisCache,
  PaperHighlightNote,
  PptDeckSpec,
  ZoteroNoteModuleKey,
} from '../types/paper';
import { buildZoteroChildNotesHtml } from './zoteroConnector';

function esc(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizeFileSlug(raw: string): string {
  return (
    (raw || 'paper')
      .replace(/[^a-zA-Z0-9\u4e00-\u9fa5\-_]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 46) || 'paper'
  );
}

function wrapWordDocument(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:w="urn:schemas-microsoft-com:office:word"
      xmlns="http://www.w3.org/TR/REC-html40">
<head>
  <meta charset="UTF-8" />
  <title>${esc(title)}</title>
  <style>
    @page {
      size: A4;
      margin: 2.0cm 2.0cm 2.0cm 2.0cm;
    }
    body {
      font-family: "Microsoft YaHei", "PingFang SC", "SimSun", Arial, sans-serif;
      font-size: 10.5pt;
      line-height: 1.65;
      color: #1e293b;
    }
    h1 {
      font-size: 18pt;
      color: #0f172a;
      border-bottom: 2pt solid #0d9488;
      padding-bottom: 6pt;
      margin-top: 0;
      margin-bottom: 10pt;
    }
    h2 {
      font-size: 13.5pt;
      color: #0f766e;
      border-left: 3.5pt solid #0d9488;
      padding-left: 8pt;
      margin-top: 16pt;
      margin-bottom: 8pt;
    }
    h3 {
      font-size: 11.5pt;
      color: #0f172a;
      margin-top: 12pt;
      margin-bottom: 5pt;
    }
    h4 {
      font-size: 10.5pt;
      color: #334155;
      margin-top: 9pt;
      margin-bottom: 4pt;
    }
    p {
      margin: 4pt 0 6pt 0;
      text-align: justify;
    }
    ul, ol {
      margin: 4pt 0 8pt 18pt;
      padding: 0;
    }
    li {
      margin-bottom: 3pt;
    }
    a {
      color: #0284c7;
      text-decoration: underline;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 8pt 0 12pt 0;
      font-size: 9.5pt;
    }
    th, td {
      border: 0.75pt solid #cbd5e1;
      padding: 5pt 7pt;
      vertical-align: top;
      text-align: left;
    }
    th {
      background-color: #f0fdfa;
      color: #0f766e;
      font-weight: bold;
    }
    .meta-table td.label {
      width: 82pt;
      background-color: #f8fafc;
      font-weight: bold;
      color: #334155;
    }
    blockquote, .callout {
      margin: 6pt 0 8pt 0;
      padding: 6pt 10pt;
      background-color: #f0fdfa;
      border-left: 3pt solid #0d9488;
      color: #134e4a;
    }
    .slide-card {
      margin: 10pt 0 14pt 0;
      padding: 9pt 12pt;
      border: 0.75pt solid #cbd5e1;
      background-color: #f8fafc;
    }
    .slide-tag {
      font-size: 9pt;
      color: #0f766e;
      font-weight: bold;
    }
    .notes-box {
      margin-top: 6pt;
      padding: 6pt 10pt;
      background-color: #fffbeb;
      border-left: 3pt solid #d97706;
      color: #78350f;
    }
    code {
      font-family: Consolas, "Courier New", monospace;
      font-size: 9.5pt;
      background-color: #f1f5f9;
      padding: 0 3pt;
    }
    .footer-note {
      margin-top: 18pt;
      padding-top: 6pt;
      border-top: 0.75pt solid #e2e8f0;
      font-size: 8.5pt;
      color: #64748b;
      text-align: center;
    }
  </style>
</head>
<body>
  ${bodyHtml}
  <div class="footer-note">本文档由 PaperMentor v0.7 研读导师自动导出，可直接用 Microsoft Word 或 WPS Office 编辑排版。</div>
</body>
</html>`;
}

function buildMetaTableHtml(paper: ExtractedPaper): string {
  const rows: Array<[string, string]> = [
    ['期刊 / 出版商', esc(paper.journal || paper.publisher || '-')],
    ['第一 / 通讯作者', esc((paper.authors || []).slice(0, 6).join(', ') || '-')],
    ['发表日期', esc(paper.publishedDate || '-')],
  ];
  if (paper.doi) {
    const doiUrl = `https://doi.org/${paper.doi.replace(/^doi:\s*/i, '')}`;
    rows.push(['DOI', `<a href="${esc(doiUrl)}">${esc(paper.doi)}</a>`]);
  }
  if (paper.url) {
    rows.push(['原文链接', `<a href="${esc(paper.url)}">${esc(paper.url)}</a>`]);
  }
  return `<table class="meta-table">
    ${rows.map(([k, v]) => `<tr><td class="label">${k}</td><td>${v}</td></tr>`).join('\n')}
  </table>`;
}

/**
 * Generates a Microsoft Word / WPS compatible `.doc` report covering the selected study modules.
 */
export function buildFullReportWordHtml(
  paper: ExtractedPaper,
  cache: PaperAnalysisCache,
  annotations: PaperHighlightNote[],
  modules: ZoteroNoteModuleKey[]
): string {
  const childNotes = buildZoteroChildNotesHtml(paper, cache, annotations, modules);
  const parts: string[] = [
    `<h1>${esc(paper.title || 'PaperMentor 论文研读报告')}</h1>`,
    buildMetaTableHtml(paper),
  ];

  if (paper.abstractText) {
    parts.push(`<div class="callout"><strong>原文摘要 (Abstract)：</strong>${esc(paper.abstractText)}</div>`);
  }

  if (childNotes.length === 0) {
    parts.push(`<p>当前勾选的模块暂无已生成内容，请先运行「全文概览」「逐段精讲」「图表解析」「方法拆解」或「苏格拉底提问」后再导出。</p>`);
  } else {
    for (const note of childNotes) {
      parts.push(`<div class="section-block">${note.note}</div>`);
    }
  }

  // Append structured reagent & data availability tables if methods module is selected
  if (modules.includes('methods') && cache.methodsBreakdown?.reagents?.length) {
    const rRows = cache.methodsBreakdown.reagents
      .map((r) => {
        const nameCell = r.productUrl
          ? `<a href="${esc(r.productUrl)}">${esc(r.name)}</a>`
          : esc(r.name);
        return `<tr><td>${esc(r.category)}</td><td>${nameCell}</td><td>${esc(r.sourceOrCatalog || '-')}</td><td>${esc(r.usage || '-')}</td></tr>`;
      })
      .join('\n');
    parts.push(
      `<h3>附表：关键试剂清单（可编辑表格）</h3>
      <table>
        <thead><tr><th>类别</th><th>试剂 / 蛋白 / 材料</th><th>来源 / 货号</th><th>用途 / 条件</th></tr></thead>
        <tbody>${rRows}</tbody>
      </table>`
    );
  }

  return wrapWordDocument(`${paper.title} - PaperMentor 研读报告`, parts.join('\n'));
}

/**
 * Generates a Microsoft Word / WPS compatible `.doc` lab-meeting speaking script from the PPT deck.
 */
export function buildPptScriptWordHtml(paper: ExtractedPaper, deck: PptDeckSpec): string {
  const parts: string[] = [
    `<h1>${esc(paper.title)} — 组会汇报全套口述讲稿</h1>`,
    buildMetaTableHtml(paper),
    `<p><strong>幻灯片总数：</strong>共 ${deck.slides.length} 页 ｜ <strong>生成时间：</strong>${esc(new Date(deck.generatedAt || Date.now()).toLocaleString('zh-CN'))}</p>`,
  ];

  for (const s of deck.slides) {
    const bulletsHtml = (s.bullets || []).length
      ? `<ul>${s.bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>`
      : '';
    const notesHtml = s.speakerNotes
      ? `<div class="notes-box"><strong>🎙️ 演讲思路与口述话术：</strong><br/>${esc(s.speakerNotes).replace(/\n/g, '<br/>')}</div>`
      : '';
    parts.push(
      `<div class="slide-card">
        <div class="slide-tag">第 ${s.slideIndex} 页 · ${esc(s.sectionTag)}</div>
        <h3 style="margin-top:3pt;">${esc(s.actionTitle)}</h3>
        ${s.subtitle ? `<p><em>${esc(s.subtitle)}</em></p>` : ''}
        ${bulletsHtml}
        ${s.highlightCallout ? `<div class="callout"><strong>核心亮点：</strong>${esc(s.highlightCallout)}</div>` : ''}
        ${notesHtml}
      </div>`
    );
  }

  return wrapWordDocument(`${paper.title} - 组会口述讲稿`, parts.join('\n'));
}

export function downloadWordDocument(htmlContent: string, baseTitle: string, suffix = '研读报告') {
  const blob = new Blob(['\uFEFF', htmlContent], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${sanitizeFileSlug(baseTitle)}_${suffix}.doc`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}
