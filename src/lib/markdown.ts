import { ExtractedPaper, PaperAnalysisCache, PaperHighlightNote } from '../types/paper';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatInline(text: string): string {
  let out = escapeHtml(text);
  // Inline code
  out = out.replace(/`([^`]+)`/g, '<code class="md-code">$1</code>');
  // Bold
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // Italic
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  return out;
}

export function renderMarkdownToHtml(md: string): string {
  if (!md) return '';
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const html: string[] = [];
  let inList: 'ul' | 'ol' | null = null;
  let inCodeBlock = false;
  let codeBuffer: string[] = [];

  const closeList = () => {
    if (inList) {
      html.push(`</${inList}>`);
      inList = null;
    }
  };

  for (const rawLine of lines) {
    if (rawLine.trim().startsWith('```')) {
      closeList();
      if (!inCodeBlock) {
        inCodeBlock = true;
        codeBuffer = [];
      } else {
        html.push(`<pre class="md-pre"><code>${escapeHtml(codeBuffer.join('\n'))}</code></pre>`);
        inCodeBlock = false;
      }
      continue;
    }

    if (inCodeBlock) {
      codeBuffer.push(rawLine);
      continue;
    }

    const line = rawLine.trim();
    if (!line) {
      closeList();
      continue;
    }

    if (/^---+$/.test(line)) {
      closeList();
      html.push('<hr class="md-hr" />');
      continue;
    }

    const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      closeList();
      const level = hMatch[1].length;
      html.push(`<h${level} class="md-h${level}">${formatInline(hMatch[2])}</h${level}>`);
      continue;
    }

    if (line.startsWith('> ')) {
      closeList();
      html.push(`<blockquote class="md-quote">${formatInline(line.slice(2))}</blockquote>`);
      continue;
    }

    const ulMatch = line.match(/^[-*+]\s+(.+)$/);
    if (ulMatch) {
      if (inList !== 'ul') {
        closeList();
        html.push('<ul class="md-ul">');
        inList = 'ul';
      }
      html.push(`<li>${formatInline(ulMatch[1])}</li>`);
      continue;
    }

    const olMatch = line.match(/^\d+[\.\)]\s+(.+)$/);
    if (olMatch) {
      if (inList !== 'ol') {
        closeList();
        html.push('<ol class="md-ol">');
        inList = 'ol';
      }
      html.push(`<li>${formatInline(olMatch[1])}</li>`);
      continue;
    }

    closeList();
    html.push(`<p class="md-p">${formatInline(line)}</p>`);
  }

  closeList();
  if (inCodeBlock && codeBuffer.length > 0) {
    html.push(`<pre class="md-pre"><code>${escapeHtml(codeBuffer.join('\n'))}</code></pre>`);
  }

  return html.join('\n');
}

export function exportFullPaperMarkdown(
  paper: ExtractedPaper,
  cache: PaperAnalysisCache,
  annotations: PaperHighlightNote[] = []
): string {
  const parts: string[] = [];
  parts.push(`# ${paper.title}\n`);
  parts.push(`- **期刊**：${paper.journal}`);
  if (paper.doi) parts.push(`- **DOI**：https://doi.org/${paper.doi}`);
  if (paper.authors.length > 0) parts.push(`- **作者**：${paper.authors.join(', ')}`);
  if (paper.publishedDate) parts.push(`- **发表日期**：${paper.publishedDate}`);
  parts.push(`- **原文链接**：${paper.url}`);
  parts.push(`- **导出时间**：${new Date().toLocaleString('zh-CN')}\n`);
  parts.push(`---\n`);

  if (cache.overviewMarkdown) {
    parts.push(`# 一、全局骨架速览\n\n${cache.overviewMarkdown}\n\n---\n`);
  }

  const analyzedFigs = paper.figures.filter((f) => cache.figures[f.id]);
  if (analyzedFigs.length > 0 || paper.figures.length > 0) {
    parts.push(`# 二、Figure 高清原图与逐子图精讲\n`);
    for (const fig of paper.figures) {
      parts.push(`## ${fig.label}：${fig.title}\n`);
      parts.push(`![${fig.label}](${fig.highResUrl})\n`);
      parts.push(`> **高清原图直链**：${fig.highResUrl}\n`);
      if (cache.figures[fig.id]) {
        parts.push(`${cache.figures[fig.id]}\n`);
      } else {
        parts.push(`*（尚未生成 AI 精讲，原图注如下）*\n\n${fig.caption}\n`);
      }
      parts.push(`---\n`);
    }
  }

  const analyzedParas = paper.paragraphs.filter((p) => cache.paragraphs[p.id]);
  if (analyzedParas.length > 0) {
    parts.push(`# 三、逐段导师带读笔记（已精读 ${analyzedParas.length} 段）\n`);
    for (const p of analyzedParas) {
      const a = cache.paragraphs[p.id];
      parts.push(`### [P${p.index} · ${p.sectionTitle}${p.subHeading ? ' / ' + p.subHeading : ''}] 【${a.role}】${a.takeaway}\n`);
      parts.push(`- **导师精讲**：${a.plainExplanation}`);
      if (a.logicChain) parts.push(`- **逻辑链**：${a.logicChain}`);
      if (a.keyTerms?.length) {
        parts.push(
          `- **核心术语**：${a.keyTerms.map((t) => `\`${t.term}\`（${t.meaning}）`).join('；')}`
        );
      }
      parts.push(`- **英文原文**：> ${p.text}\n`);
    }
    parts.push(`---\n`);
  }

  if (cache.labMeetingMarkdown) {
    parts.push(`# 四、组会汇报 PPT 提纲与口述讲稿\n\n${cache.labMeetingMarkdown}\n`);
  }

  if (cache.voiceHistory && cache.voiceHistory.length > 0) {
    parts.push(`---\n\n# 五、语音导师答疑记录\n`);
    for (const turn of cache.voiceHistory) {
      const timeStr = new Date(turn.timestamp).toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
      });
      if (turn.role === 'user') {
        const ctxNote = turn.contextSummary ? ` *(${turn.contextSummary})*` : '';
        parts.push(`### 🙋 学生提问 (${timeStr})${ctxNote}\n\n${turn.content}\n`);
      } else {
        const locTags: string[] = [];
        for (const pid of turn.locatedParagraphIds || []) {
          const p = paper.paragraphs.find((item) => item.id === pid);
          locTags.push(p ? `P${p.index} (${p.sectionTitle})` : pid);
        }
        for (const fid of turn.locatedFigureIds || []) {
          const f = paper.figures.find((item) => item.id === fid);
          locTags.push(f ? f.label : fid);
        }
        const locLine = locTags.length > 0 ? `> 🎯 **定位锚点**：${locTags.join(' · ')}\n\n` : '';
        parts.push(`### 🧬 导师回答 (${timeStr})\n\n${locLine}${turn.content}\n`);
      }
    }
  }

  if (annotations.length > 0) {
    const colorIcon: Record<string, string> = {
      yellow: '🟡 重点',
      green: '🟢 实验/数据',
      blue: '🔵 机制/术语',
      pink: '🩷 疑问/启发',
    };
    parts.push(`---\n\n# 六、我的网页划线与研读备注（共 ${annotations.length} 条）\n`);
    for (const ann of annotations) {
      const loc = ann.paragraphIndex
        ? `P${ann.paragraphIndex}${ann.sectionTitle ? ' · ' + ann.sectionTitle : ''}`
        : ann.sectionTitle || '正文';
      parts.push(`### ${colorIcon[ann.color] || '🟡'} [${loc}]`);
      parts.push(`> ${ann.exact}\n`);
      if (ann.note) {
        parts.push(`- **我的备注**：${ann.note}\n`);
      }
    }
  }

  const parsedMap = cache.parsedAttachments || {};
  const hasAttachmentsInfo =
    (paper.attachments && paper.attachments.length > 0) ||
    (paper.accessions && paper.accessions.length > 0) ||
    Object.keys(parsedMap).length > 0;

  if (hasAttachmentsInfo) {
    parts.push(`---\n\n# 七、审稿意见、附属材料与原始数据精讲\n`);
    if (paper.accessions && paper.accessions.length > 0) {
      parts.push(`## 公共数据库与代码仓库直链`);
      for (const acc of paper.accessions) {
        parts.push(`- **${acc.database}**: [${acc.accession}](${acc.url})`);
      }
      parts.push('');
    }
    for (const att of paper.attachments || []) {
      parts.push(`## [${att.category}] ${att.title} (${att.fileType.toUpperCase()})`);
      parts.push(`- **原文件直链**：${att.url}\n`);
      const parsed = parsedMap[att.id];
      if (parsed?.aiAnalysisMarkdown) {
        parts.push(`${parsed.aiAnalysisMarkdown}\n`);
      }
    }
  }

  if (cache.pptDeck && cache.pptDeck.slides.length > 0) {
    parts.push(`---\n\n# 八、学术汇报 PPT 与关联背景文献摘要\n`);
    parts.push(`> 配色风格：**${cache.pptDeck.theme}** ｜ 共 **${cache.pptDeck.slides.length}** 页幻灯片\n`);
    if (cache.pptDeck.relatedLiterature.length > 0) {
      parts.push(`## 关联背景文献汇总\n`);
      for (let i = 0; i < cache.pptDeck.relatedLiterature.length; i++) {
        const lit = cache.pptDeck.relatedLiterature[i];
        const linkPart = lit.doi
          ? `[DOI:${lit.doi}](https://doi.org/${lit.doi})`
          : lit.url
            ? `[Link](${lit.url})`
            : '';
        parts.push(
          `${i + 1}. **${lit.title}** — ${lit.journal || lit.source} (${lit.year || 'N/A'}) ${linkPart} \`${lit.relevanceTag || ''}\``,
        );
      }
      parts.push('');
    }
    parts.push(`## PPT 逐页大纲与演讲备注\n`);
    for (const s of cache.pptDeck.slides) {
      parts.push(`### Slide ${s.slideIndex} · [${s.sectionTag}] ${s.actionTitle}`);
      if (s.subtitle) parts.push(`- 副标题：${s.subtitle}`);
      for (const b of s.bullets) {
        parts.push(`- ${b}`);
      }
      if (s.highlightCallout) {
        parts.push(`- **核心亮点**：${s.highlightCallout}`);
      }
      if (s.speakerNotes) {
        parts.push(`\n> 🎙️ **演讲备注**：${s.speakerNotes}`);
      }
      parts.push('');
    }
  }

  if (cache.socraticQaByFocus) {
    const focusEntries = Object.entries(cache.socraticQaByFocus).filter(
      ([, entry]) => entry?.items?.length
    );
    if (focusEntries.length > 0) {
      parts.push(`---\n\n# 九、苏格拉底提问与批判思考（组会答辩预案）\n`);
      for (const [focus, entry] of focusEntries) {
        if (!entry?.items?.length) continue;
        parts.push(`## 维度：${focus}\n`);
        entry.items.forEach((it, idx) => {
          parts.push(`### Q${idx + 1} [${it.tag}] ${it.question}${it.relatedRef ? `（关联：${it.relatedRef}）` : ''}`);
          if (it.socraticHint) parts.push(`- **💡 苏格拉底引导思考**：${it.socraticHint}`);
          if (it.suggestedAnswer) parts.push(`- **🎯 参考答辩回答**：${it.suggestedAnswer}`);
          parts.push('');
        });
      }
    }
  }

  return parts.join('\n');
}
