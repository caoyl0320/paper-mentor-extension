import type {
  BioCartoonGlyph,
  MechanismDiagramSpec,
  MechanismStageSpec,
  PptThemeId,
} from '../types/paper';

interface DiagramThemePalette {
  primary: string;
  accent: string;
  accentSoft: string;
  cardBg: string;
  cardBorder: string;
  badgeBg: string;
  badgeText: string;
  canvasBg: string;
  summaryBg: string;
  summaryBorder: string;
  textDark: string;
  textMuted: string;
}

const THEME_PALETTES: Record<PptThemeId, DiagramThemePalette> = {
  navy: {
    primary: '#0F2942',
    accent: '#2563EB',
    accentSoft: '#DBEAFE',
    cardBg: '#FFFFFF',
    cardBorder: '#BFDBFE',
    badgeBg: '#EFF6FF',
    badgeText: '#1D4ED8',
    canvasBg: '#F8FAFC',
    summaryBg: '#EFF6FF',
    summaryBorder: '#3B82F6',
    textDark: '#0F172A',
    textMuted: '#475569',
  },
  emerald: {
    primary: '#064E3B',
    accent: '#0D9488',
    accentSoft: '#CCFBF1',
    cardBg: '#FFFFFF',
    cardBorder: '#99F6E4',
    badgeBg: '#ECFDF5',
    badgeText: '#0F766E',
    canvasBg: '#F4FBF9',
    summaryBg: '#ECFDF5',
    summaryBorder: '#14B8A6',
    textDark: '#062E25',
    textMuted: '#3F6259',
  },
  minimal: {
    primary: '#18181B',
    accent: '#4F46E5',
    accentSoft: '#E0E7FF',
    cardBg: '#FFFFFF',
    cardBorder: '#E4E4E7',
    badgeBg: '#F5F3FF',
    badgeText: '#4338CA',
    canvasBg: '#FAFAFA',
    summaryBg: '#F4F4F5',
    summaryBorder: '#4F46E5',
    textDark: '#18181B',
    textMuted: '#52525B',
  },
};

export function escapeXml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function charWidthUnits(ch: string): number {
  const code = ch.charCodeAt(0);
  if (
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0x3000 && code <= 0x30ff) ||
    (code >= 0xff00 && code <= 0xffef)
  ) {
    return 1.85;
  }
  return 1.0;
}

/**
 * Wraps mixed CJK + English strings cleanly into bounded lines for SVG/Canvas text rendering.
 */
export function wrapTextLines(
  rawText: string,
  maxUnitsPerLine: number,
  maxLines = 3,
): string[] {
  const text = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!text) return [];

  const lines: string[] = [];
  let current = '';
  let currentUnits = 0;

  // Tokenize keeping ASCII word/punctuation chunks intact while splitting CJK chars individually
  const tokens = text.match(/[A-Za-z0-9._+-]+(?:\s+)?|\s+|./gu) || [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === ' ' && !current) continue;
    let tokenUnits = 0;
    for (const ch of token) tokenUnits += charWidthUnits(ch);

    if (currentUnits + tokenUnits <= maxUnitsPerLine) {
      current += token;
      currentUnits += tokenUnits;
      continue;
    }

    if (current.trim()) {
      lines.push(current.trim());
      current = '';
      currentUnits = 0;
      if (lines.length >= maxLines) {
        break;
      }
      const trimmedTok = token.replace(/^\s+/, '');
      if (trimmedTok) {
        let trimmedUnits = 0;
        for (const ch of trimmedTok) trimmedUnits += charWidthUnits(ch);
        if (trimmedUnits <= maxUnitsPerLine) {
          current = trimmedTok;
          currentUnits = trimmedUnits;
        } else {
          // Break overly long English token cleanly
          for (const ch of trimmedTok) {
            const u = charWidthUnits(ch);
            if (currentUnits + u > maxUnitsPerLine) {
              lines.push(current.trim());
              current = ch;
              currentUnits = u;
              if (lines.length >= maxLines) break;
            } else {
              current += ch;
              currentUnits += u;
            }
          }
        }
      }
    } else {
      // Single long token exceeds empty line
      for (const ch of token.trim()) {
        const u = charWidthUnits(ch);
        if (currentUnits + u > maxUnitsPerLine) {
          lines.push(current);
          current = ch;
          currentUnits = u;
          if (lines.length >= maxLines) break;
        } else {
          current += ch;
          currentUnits += u;
        }
      }
    }
    if (lines.length >= maxLines) break;
  }

  if (current.trim() && lines.length < maxLines) {
    lines.push(current.trim());
  } else if (current.trim() && lines.length === maxLines) {
    const last = lines[maxLines - 1];
    lines[maxLines - 1] = last.length > 2 ? `${last.slice(0, -1)}…` : `${last}…`;
  }

  return lines.slice(0, maxLines);
}

function renderBioGlyphSvg(
  glyph: BioCartoonGlyph,
  cx: number,
  cy: number,
  accentColor: string,
  secondaryColor: string,
): string {
  const c1 = escapeXml(accentColor);
  const c2 = escapeXml(secondaryColor);

  switch (glyph) {
    case 'cell_membrane': {
      const heads: string[] = [];
      for (let i = -4; i <= 4; i++) {
        if (i === 0) continue;
        const hx = cx + i * 16;
        heads.push(
          `<line x1="${hx - 3}" y1="${cy - 18}" x2="${hx - 3}" y2="${cy - 3}" stroke="#94A3B8" stroke-width="1.6"/>`,
          `<line x1="${hx + 3}" y1="${cy - 18}" x2="${hx + 3}" y2="${cy - 3}" stroke="#94A3B8" stroke-width="1.6"/>`,
          `<line x1="${hx - 3}" y1="${cy + 3}" x2="${hx - 3}" y2="${cy + 18}" stroke="#94A3B8" stroke-width="1.6"/>`,
          `<line x1="${hx + 3}" y1="${cy + 3}" x2="${hx + 3}" y2="${cy + 18}" stroke="#94A3B8" stroke-width="1.6"/>`,
          `<circle cx="${hx}" cy="${cy - 22}" r="6" fill="#F59E0B" stroke="#B45309" stroke-width="1.2"/>`,
          `<circle cx="${hx}" cy="${cy + 22}" r="6" fill="#F59E0B" stroke="#B45309" stroke-width="1.2"/>`,
        );
      }
      return `
        <g>
          <rect x="${cx - 76}" y="${cy - 24}" width="152" height="48" rx="14" fill="#FEF3C7" opacity="0.5"/>
          ${heads.join('')}
          <rect x="${cx - 11}" y="${cy - 36}" width="22" height="72" rx="9" fill="${c1}" stroke="#FFFFFF" stroke-width="2"/>
          <rect x="${cx - 4}" y="${cy - 32}" width="8" height="64" rx="4" fill="#E0F2FE" opacity="0.9"/>
          <circle cx="${cx}" cy="${cy - 44}" r="6" fill="${c2}"/>
        </g>`;
    }

    case 'nucleus':
      return `
        <g>
          <circle cx="${cx}" cy="${cy}" r="50" fill="#EEF2FF" stroke="${c1}" stroke-width="3.5" stroke-dasharray="18 5"/>
          <circle cx="${cx}" cy="${cy}" r="42" fill="#E0E7FF" stroke="#6366F1" stroke-width="1.8"/>
          <circle cx="${cx + 12}" cy="${cy - 8}" r="14" fill="#818CF8" opacity="0.75"/>
          <path d="M ${cx - 26} ${cy + 10} Q ${cx - 10} ${cy - 18}, ${cx + 4} ${cy + 6} T ${cx + 28} ${cy + 16}" fill="none" stroke="${c2}" stroke-width="3" stroke-linecap="round"/>
          <path d="M ${cx - 22} ${cy - 14} Q ${cx - 4} ${cy + 4}, ${cx + 14} ${cy - 20}" fill="none" stroke="#4338CA" stroke-width="2.2" stroke-linecap="round"/>
        </g>`;

    case 'gene_dna':
      return `
        <g>
          <path d="M ${cx - 56} ${cy - 14} C ${cx - 32} ${cy - 36}, ${cx - 8} ${cy + 14}, ${cx + 16} ${cy - 14} S ${cx + 52} ${cy + 14}, ${cx + 64} ${cy - 12}" fill="none" stroke="${c1}" stroke-width="4" stroke-linecap="round"/>
          <path d="M ${cx - 56} ${cy + 14} C ${cx - 32} ${cy + 36}, ${cx - 8} ${cy - 14}, ${cx + 16} ${cy + 14} S ${cx + 52} ${cy - 14}, ${cx + 64} ${cy + 12}" fill="none" stroke="#EC4899" stroke-width="4" stroke-linecap="round"/>
          <line x1="${cx - 40}" y1="${cy - 20}" x2="${cx - 40}" y2="${cy + 20}" stroke="#64748B" stroke-width="2.2"/>
          <line x1="${cx - 20}" y1="${cy - 11}" x2="${cx - 20}" y2="${cy + 11}" stroke="#64748B" stroke-width="2.2"/>
          <line x1="${cx + 2}" y1="${cy - 11}" x2="${cx + 2}" y2="${cy + 11}" stroke="#64748B" stroke-width="2.2"/>
          <line x1="${cx + 26}" y1="${cy - 18}" x2="${cx + 26}" y2="${cy + 18}" stroke="#64748B" stroke-width="2.2"/>
          <line x1="${cx + 48}" y1="${cy - 10}" x2="${cx + 48}" y2="${cy + 10}" stroke="#64748B" stroke-width="2.2"/>
          <path d="M ${cx - 10} ${cy - 22} L ${cx - 10} ${cy - 40} L ${cx + 24} ${cy - 40}" fill="none" stroke="${c2}" stroke-width="3" stroke-linecap="round"/>
          <polygon points="${cx + 22},${cy - 46} ${cx + 34},${cy - 40} ${cx + 22},${cy - 34}" fill="${c2}"/>
        </g>`;

    case 'protein_complex':
      return `
        <g>
          <ellipse cx="${cx - 22}" cy="${cy + 6}" rx="28" ry="22" fill="${c1}" opacity="0.88" stroke="#FFFFFF" stroke-width="2"/>
          <ellipse cx="${cx + 20}" cy="${cy + 10}" rx="26" ry="20" fill="#3B82F6" opacity="0.85" stroke="#FFFFFF" stroke-width="2"/>
          <ellipse cx="${cx}" cy="${cy - 18}" rx="25" ry="19" fill="${c2}" opacity="0.92" stroke="#FFFFFF" stroke-width="2"/>
          <circle cx="${cx + 28}" cy="${cy - 26}" r="11" fill="#F59E0B" stroke="#FFFFFF" stroke-width="2"/>
          <text x="${cx + 28}" y="${cy - 22}" text-anchor="middle" font-size="12" font-weight="700" fill="#FFFFFF">P</text>
          <circle cx="${cx - 8}" cy="${cy}" r="7" fill="#FFFFFF" opacity="0.35"/>
        </g>`;

    case 'receptor_channel':
      return `
        <g>
          <rect x="${cx - 64}" y="${cy + 4}" width="128" height="20" rx="8" fill="#FDE68A" stroke="#D97706" stroke-width="1.5"/>
          <path d="M ${cx - 16} ${cy + 28} L ${cx - 16} ${cy - 8} L ${cx - 34} ${cy - 30} L ${cx - 22} ${cy - 38} L ${cx - 4} ${cy - 14} L ${cx - 4} ${cy + 28} Z" fill="${c1}"/>
          <path d="M ${cx + 16} ${cy + 28} L ${cx + 16} ${cy - 8} L ${cx + 34} ${cy - 30} L ${cx + 22} ${cy - 38} L ${cx + 4} ${cy - 14} L ${cx + 4} ${cy + 28} Z" fill="${c2}"/>
          <circle cx="${cx}" cy="${cy - 36}" r="11" fill="#EF4444" stroke="#FFFFFF" stroke-width="2"/>
          <path d="M ${cx} ${cy + 32} L ${cx} ${cy + 46}" stroke="${c1}" stroke-width="3" stroke-dasharray="3 3"/>
        </g>`;

    case 'mitochondria':
      return `
        <g>
          <ellipse cx="${cx}" cy="${cy}" rx="56" ry="30" fill="#FEE2E2" stroke="#DC2626" stroke-width="3"/>
          <path d="M ${cx - 42} ${cy} Q ${cx - 32} ${cy - 18}, ${cx - 22} ${cy} T ${cx - 2} ${cy} T ${cx + 18} ${cy} T ${cx + 38} ${cy}" fill="none" stroke="#EF4444" stroke-width="3" stroke-linecap="round"/>
          <polygon points="${cx - 6},${cy - 38} ${cx + 4},${cy - 22} ${cx - 1},${cy - 22} ${cx + 6},${cy - 8} ${cx - 8},${cy - 24} ${cx - 2},${cy - 24}" fill="#F59E0B"/>
          <circle cx="${cx + 36}" cy="${cy - 26}" r="8" fill="#F59E0B" opacity="0.85"/>
        </g>`;

    case 'vesicle_exosome':
      return `
        <g>
          <circle cx="${cx}" cy="${cy}" r="38" fill="#E0F2FE" stroke="${c1}" stroke-width="4" stroke-dasharray="10 4"/>
          <circle cx="${cx}" cy="${cy}" r="28" fill="#F0F9FF" stroke="${c2}" stroke-width="1.5"/>
          <circle cx="${cx - 10}" cy="${cy - 6}" r="6" fill="#EC4899"/>
          <circle cx="${cx + 10}" cy="${cy + 6}" r="7" fill="${c1}"/>
          <circle cx="${cx + 6}" cy="${cy - 12}" r="5" fill="#10B981"/>
          <circle cx="${cx - 42}" cy="${cy - 10}" r="4" fill="#F59E0B"/>
          <circle cx="${cx + 40}" cy="${cy + 14}" r="4" fill="#F59E0B"/>
          <circle cx="${cx + 12}" cy="${cy - 41}" r="4" fill="#F59E0B"/>
        </g>`;

    case 'microbe_virus':
      return `
        <g>
          <line x1="${cx}" y1="${cy - 46}" x2="${cx}" y2="${cy + 46}" stroke="${c2}" stroke-width="3"/>
          <line x1="${cx - 46}" y1="${cy}" x2="${cx + 46}" y2="${cy}" stroke="${c2}" stroke-width="3"/>
          <line x1="${cx - 33}" y1="${cy - 33}" x2="${cx + 33}" y2="${cy + 33}" stroke="${c2}" stroke-width="3"/>
          <line x1="${cx + 33}" y1="${cy - 33}" x2="${cx - 33}" y2="${cy + 33}" stroke="${c2}" stroke-width="3"/>
          <circle cx="${cx}" cy="${cy - 46}" r="5" fill="#EF4444"/>
          <circle cx="${cx}" cy="${cy + 46}" r="5" fill="#EF4444"/>
          <circle cx="${cx - 46}" cy="${cy}" r="5" fill="#EF4444"/>
          <circle cx="${cx + 46}" cy="${cy}" r="5" fill="#EF4444"/>
          <circle cx="${cx}" cy="${cy}" r="30" fill="#ECFDF5" stroke="${c1}" stroke-width="3.5"/>
          <path d="M ${cx - 14} ${cy} Q ${cx - 4} ${cy - 14}, ${cx + 6} ${cy} T ${cx + 16} ${cy}" fill="none" stroke="#DC2626" stroke-width="3" stroke-linecap="round"/>
        </g>`;

    case 'small_molecule':
      return `
        <g>
          <polygon points="${cx - 26},${cy - 16} ${cx - 6},${cy - 28} ${cx + 14},${cy - 16} ${cx + 14},${cy + 8} ${cx - 6},${cy + 20} ${cx - 26},${cy + 8}" fill="#EFF6FF" stroke="${c1}" stroke-width="3.2"/>
          <polygon points="${cx - 19},${cy - 12} ${cx - 6},${cy - 20} ${cx + 7},${cy - 12} ${cx + 7},${cy + 4} ${cx - 6},${cy + 12} ${cx - 19},${cy + 4}" fill="none" stroke="#60A5FA" stroke-width="1.5"/>
          <line x1="${cx + 14}" y1="${cy - 4}" x2="${cx + 36}" y2="${cy - 16}" stroke="#475569" stroke-width="3"/>
          <line x1="${cx - 6}" y1="${cy + 20}" x2="${cx - 6}" y2="${cy + 38}" stroke="#475569" stroke-width="3"/>
          <circle cx="${cx + 40}" cy="${cy - 18}" r="10" fill="#EF4444" stroke="#FFFFFF" stroke-width="2"/>
          <circle cx="${cx - 6}" cy="${cy + 40}" r="9" fill="#10B981" stroke="#FFFFFF" stroke-width="2"/>
          <circle cx="${cx - 32}" cy="${cy - 20}" r="8" fill="#3B82F6" stroke="#FFFFFF" stroke-width="2"/>
        </g>`;

    case 'pathway_arrow_cycle':
    default:
      return `
        <g>
          <path d="M ${cx - 30} ${cy - 24} A 38 38 0 0 1 ${cx + 34} ${cy - 14}" fill="none" stroke="${c1}" stroke-width="4.5" stroke-linecap="round"/>
          <polygon points="${cx + 38},${cy - 22} ${cx + 40},${cy - 6} ${cx + 25},${cy - 11}" fill="${c1}"/>
          <path d="M ${cx + 32} ${cy + 18} A 38 38 0 0 1 ${cx - 28} ${cy + 24}" fill="none" stroke="${c2}" stroke-width="4.5" stroke-linecap="round"/>
          <polygon points="${cx - 36},${cy + 28} ${cx - 34},${cy + 13} ${cx - 21},${cy + 20}" fill="${c2}"/>
          <path d="M ${cx - 36} ${cy + 6} A 38 38 0 0 1 ${cx - 28} ${cy - 24}" fill="none" stroke="#F59E0B" stroke-width="4" stroke-linecap="round"/>
          <circle cx="${cx}" cy="${cy}" r="16" fill="${c1}" opacity="0.18"/>
          <circle cx="${cx}" cy="${cy}" r="9" fill="${c2}"/>
        </g>`;
  }
}

export function renderMechanismCartoonSvg(
  spec: MechanismDiagramSpec,
  themeId: PptThemeId = 'navy',
): string {
  const palette = THEME_PALETTES[themeId] || THEME_PALETTES.navy;
  const W = 1600;
  const H = 760;

  const rawStages: MechanismStageSpec[] = Array.isArray(spec.stages) && spec.stages.length > 0
    ? spec.stages.slice(0, 5)
    : [
        {
          stepNumber: 1,
          title: '上游触发信号',
          subtitle: 'Upstream Cue',
          glyph: 'cell_membrane',
          keyEntities: ['Signal', 'Receptor'],
          outcomeBadge: '信号激活',
        },
        {
          stepNumber: 2,
          title: '核心分子调控',
          subtitle: 'Core Regulation',
          glyph: 'protein_complex',
          keyEntities: ['Complex', 'Pathway'],
          outcomeBadge: '级联传导',
        },
        {
          stepNumber: 3,
          title: '表型功能输出',
          subtitle: 'Biological Outcome',
          glyph: 'pathway_arrow_cycle',
          keyEntities: ['Gene', 'Phenotype'],
          outcomeBadge: '功能重塑',
        },
      ];

  const count = rawStages.length;
  const marginX = 48;
  const arrowGap = count <= 3 ? 58 : count === 4 ? 44 : 32;
  const usableWidth = W - marginX * 2 - arrowGap * (count - 1);
  const cardW = Math.floor(usableWidth / count);
  const cardY = 136;
  const cardH = 472;

  const badgeLabel =
    spec.diagramKind === 'background_hypothesis'
      ? 'BACKGROUND HYPOTHESIS · 背景推演与核心科学问题'
      : 'WORKING MODEL · 本研究核心机制模式图';

  const stageSvgs: string[] = [];
  const arrowSvgs: string[] = [];

  const titleUnits = count >= 5 ? 16 : count === 4 ? 20 : 26;
  const subUnits = count >= 5 ? 18 : count === 4 ? 22 : 28;

  for (let i = 0; i < count; i++) {
    const st = rawStages[i];
    const x = marginX + i * (cardW + arrowGap);
    const cx = x + cardW / 2;
    const stageAccent = st.highlightColor || palette.accent;

    const titleLines = wrapTextLines(st.title || `阶段 ${i + 1}`, titleUnits, 2);
    const subLines = wrapTextLines(st.subtitle || '', subUnits, 2);
    const entities = (st.keyEntities || []).slice(0, 3);

    const glyphSvg = renderBioGlyphSvg(
      st.glyph || 'protein_complex',
      cx,
      cardY + 122,
      stageAccent,
      palette.primary,
    );

    const titleSvg = titleLines
      .map(
        (line, li) =>
          `<text x="${cx}" y="${cardY + 216 + li * 28}" text-anchor="middle" font-size="22" font-weight="700" fill="${palette.textDark}">${escapeXml(line)}</text>`,
      )
      .join('');

    const subBaseY = cardY + 220 + titleLines.length * 28;
    const subSvg = subLines
      .map(
        (line, li) =>
          `<text x="${cx}" y="${subBaseY + li * 22}" text-anchor="middle" font-size="16" fill="${palette.textMuted}">${escapeXml(line)}</text>`,
      )
      .join('');

    // Render up to 3 entity pill chips cleanly
    const chipY = cardY + 332;
    const chipAreaW = cardW - 28;
    const chipsSvg = entities
      .map((ent, ei) => {
        const cleanEnt = ent.length > 16 ? `${ent.slice(0, 15)}…` : ent;
        const rows = entities.length === 1 ? 1 : entities.length === 2 ? 2 : 3;
        const perChipW = Math.min(chipAreaW, Math.max(90, Math.floor((chipAreaW - (rows - 1) * 8) / rows)));
        const totalChipsW = perChipW * entities.length + (entities.length - 1) * 8;
        const chipX = cx - totalChipsW / 2 + ei * (perChipW + 8);
        return `
          <rect x="${chipX}" y="${chipY}" width="${perChipW}" height="32" rx="16" fill="${palette.badgeBg}" stroke="${palette.cardBorder}" stroke-width="1.2"/>
          <text x="${chipX + perChipW / 2}" y="${chipY + 21}" text-anchor="middle" font-size="13.5" font-weight="600" fill="${palette.badgeText}">${escapeXml(cleanEnt)}</text>`;
      })
      .join('');

    const badgeText = st.outcomeBadge || '机制节点';
    const badgeTrunc = badgeText.length > 22 ? `${badgeText.slice(0, 21)}…` : badgeText;

    stageSvgs.push(`
      <g filter="url(#pm-card-shadow)">
        <rect x="${x}" y="${cardY}" width="${cardW}" height="${cardH}" rx="18" fill="${palette.cardBg}" stroke="${palette.cardBorder}" stroke-width="2"/>
        <path d="M ${x + 18} ${cardY} H ${x + cardW - 18} Q ${x + cardW} ${cardY} ${x + cardW} ${cardY + 18} V ${cardY + 46} H ${x} V ${cardY + 18} Q ${x} ${cardY} ${x + 18} ${cardY} Z" fill="${palette.badgeBg}"/>
        <circle cx="${x + 28}" cy="${cardY + 24}" r="14" fill="${stageAccent}"/>
        <text x="${x + 28}" y="${cardY + 29}" text-anchor="middle" font-size="14" font-weight="700" fill="#FFFFFF">${st.stepNumber || i + 1}</text>
        <text x="${x + 52}" y="${cardY + 29}" font-size="14" font-weight="700" fill="${palette.primary}">STAGE ${st.stepNumber || i + 1}</text>
        ${glyphSvg}
        ${titleSvg}
        ${subSvg}
        ${chipsSvg}
        <rect x="${x + 20}" y="${cardY + cardH - 58}" width="${cardW - 40}" height="38" rx="10" fill="${stageAccent}"/>
        <text x="${cx}" y="${cardY + cardH - 34}" text-anchor="middle" font-size="15.5" font-weight="700" fill="#FFFFFF">${escapeXml(badgeTrunc)}</text>
      </g>`);

    if (i < count - 1) {
      const x1 = x + cardW + 4;
      const x2 = x + cardW + arrowGap - 6;
      const midX = (x1 + x2) / 2;
      const arrowY = cardY + 225;
      arrowSvgs.push(`
        <g>
          <path d="M ${x1} ${arrowY} Q ${midX} ${arrowY - 26}, ${x2} ${arrowY}" fill="none" stroke="${palette.accent}" stroke-width="4" marker-end="url(#pm-arrow)"/>
          <circle cx="${midX}" cy="${arrowY - 13}" r="5" fill="#F59E0B" stroke="#FFFFFF" stroke-width="1.5"/>
        </g>`);
    }
  }

  const takeawayLines = wrapTextLines(
    spec.bottomTakeaway || '通过多层分子与细胞表型联动，阐明关键调控因果链条。',
    92,
    2,
  );
  const takeawaySvg = takeawayLines
    .map(
      (line, li) =>
        `<text x="196" y="${666 + li * 25}" font-size="18.5" font-weight="600" fill="${palette.textDark}">${escapeXml(line)}</text>`,
    )
    .join('');

  const mainTitle = wrapTextLines(spec.title || '机制模式示意图', 54, 1)[0] || '';
  const subHeader = wrapTextLines(spec.subtitle || '', 72, 1)[0] || '';

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="'Microsoft YaHei', 'PingFang SC', 'Noto Sans CJK SC', 'Inter', Arial, sans-serif">
  <defs>
    <filter id="pm-card-shadow" x="-4%" y="-4%" width="108%" height="110%">
      <feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="#0F172A" flood-opacity="0.08"/>
    </filter>
    <marker id="pm-arrow" markerWidth="12" markerHeight="12" refX="9" refY="6" orient="auto">
      <polygon points="0,1 11,6 0,11 2.5,6" fill="${palette.accent}"/>
    </marker>
  </defs>

  <rect width="${W}" height="${H}" rx="20" fill="${palette.canvasBg}"/>
  <rect x="0" y="0" width="${W}" height="8" fill="${palette.accent}"/>

  <rect x="48" y="24" width="380" height="28" rx="14" fill="${palette.accentSoft}"/>
  <text x="238" y="43" text-anchor="middle" font-size="13" font-weight="700" fill="${palette.badgeText}">${escapeXml(badgeLabel)}</text>

  <text x="48" y="84" font-size="28" font-weight="800" fill="${palette.primary}">${escapeXml(mainTitle)}</text>
  <text x="48" y="112" font-size="17" fill="${palette.textMuted}">${escapeXml(subHeader)}</text>

  ${stageSvgs.join('\n')}
  ${arrowSvgs.join('\n')}

  <rect x="48" y="632" width="${W - 96}" height="96" rx="14" fill="${palette.summaryBg}" stroke="${palette.summaryBorder}" stroke-width="2"/>
  <rect x="48" y="632" width="10" height="96" rx="4" fill="${palette.summaryBorder}"/>
  <rect x="74" y="652" width="106" height="32" rx="8" fill="${palette.primary}"/>
  <text x="127" y="673" text-anchor="middle" font-size="14" font-weight="700" fill="#FFFFFF">核心要点</text>
  ${takeawaySvg}
</svg>`;
}

/**
 * Browser-only rasterizer: renders the crisp SVG cartoon into a high-DPI 2000x950 PNG dataUrl
 * for guaranteed native PowerPoint / WPS / Google Slides compatibility.
 */
export async function svgToPngDataUrl(
  svgString: string,
  width = 2000,
  height = 950,
): Promise<string> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    throw new Error('svgToPngDataUrl requires a browser DOM/Canvas environment.');
  }

  const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const blobUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('SVG 离屏光栅化加载失败'));
      image.src = blobUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('无法创建 Canvas 2D 上下文');
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}
