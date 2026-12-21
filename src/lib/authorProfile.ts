import { CorrespondingAuthorProfile, ExtractedPaper } from '../types/paper';
import { cleanDoi } from './metrics';

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function extractInitials(name: string): string {
  const parts = String(name || 'PI')
    .replace(/[,.;:]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'PI';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/**
 * Generates an elegant academic monogram SVG avatar data URL when no public headshot is available.
 */
export function generateAuthorMonogramSvgDataUrl(
  name: string,
  accentHex = '0D9488',
  bgHex = '0F172A'
): string {
  const ac = accentHex.replace(/^#/, '');
  const bg = bgHex.replace(/^#/, '');
  const initials = escapeXml(extractInitials(name));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#${bg}"/>
        <stop offset="100%" stop-color="#${ac}"/>
      </linearGradient>
    </defs>
    <rect width="320" height="320" rx="160" fill="url(#g)"/>
    <circle cx="160" cy="160" r="142" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="4"/>
    <text x="160" y="182" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="112" font-weight="700" fill="#FFFFFF" letter-spacing="4">${initials}</text>
    <text x="160" y="252" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="18" font-weight="600" fill="rgba(255,255,255,0.82)">CORRESPONDING AUTHOR</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

async function fetchJsonSafe(url: string, headers: Record<string, string> = {}, timeoutMs = 8000): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json', ...headers },
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchImageUrlToDataUrl(imageUrl: string): Promise<string | undefined> {
  if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) return undefined;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const resp = await fetch(imageUrl, { signal: controller.signal });
    if (!resp.ok) return undefined;
    const blob = await resp.blob();
    if (!blob.type.startsWith('image/')) return undefined;
    return await new Promise<string | undefined>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : undefined);
      reader.onerror = () => resolve(undefined);
      reader.readAsDataURL(blob);
    });
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches corresponding author biography, affiliations, research topics, links, and portrait photo
 * from webpage metadata + OpenAlex + ORCID Public API + Wikipedia REST summary.
 */
export async function fetchCorrespondingAuthorProfile(
  paper: ExtractedPaper,
  themeAccent = '0D9488',
  themePrimary = '0F172A'
): Promise<CorrespondingAuthorProfile> {
  const domCorr = paper.correspondingAuthors?.[0];
  let name = domCorr?.name || paper.authors?.[paper.authors.length - 1] || 'Corresponding Author';
  let email = domCorr?.email;
  let orcid = domCorr?.orcid;
  let affiliation = domCorr?.affiliation;
  let openAlexId: string | undefined;
  let hIndex: number | undefined;
  let citedByCount: number | undefined;
  let worksCount: number | undefined;
  let researchTopics: string[] = [];
  const bioHighlights: string[] = [];
  const profileLinks: Array<{ label: string; url: string }> = [];
  let photoUrl: string | undefined;
  let photoDataUrl: string | undefined;

  const pushLink = (label: string, url: string) => {
    if (!url || !/^https?:\/\//i.test(url)) return;
    if (profileLinks.some((l) => l.url === url)) return;
    profileLinks.push({ label, url });
  };

  // 1. OpenAlex work authorships to pinpoint corresponding author + IDs
  const doi = cleanDoi(paper.doi || '');
  let oaAuthorIdUrl = '';
  if (doi) {
    const work = await fetchJsonSafe(
      `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(doi)}?select=authorships&mailto=papermentor@example.org`
    );
    const authorships: any[] = Array.isArray(work?.authorships) ? work.authorships : [];
    const corrAuth =
      authorships.find((a) => a?.is_corresponding) ||
      authorships.find((a) =>
        a?.author?.display_name &&
        name &&
        String(a.author.display_name).toLowerCase().includes(name.split(/[\s,]+/)[0].toLowerCase())
      ) ||
      authorships[authorships.length - 1];

    if (corrAuth) {
      if (corrAuth.author?.display_name) name = String(corrAuth.author.display_name);
      if (corrAuth.author?.id) oaAuthorIdUrl = String(corrAuth.author.id);
      if (!orcid && corrAuth.author?.orcid) {
        const m = String(corrAuth.author.orcid).match(/\d{4}-\d{4}-\d{4}-\d{3}[\dX]/i);
        if (m) orcid = m[0];
      }
      if (!affiliation && Array.isArray(corrAuth.institutions) && corrAuth.institutions[0]?.display_name) {
        affiliation = String(corrAuth.institutions[0].display_name);
      }
    }
  }

  // 2. OpenAlex author profile (affiliations, topics, h-index, cited count, wikipedia link)
  let wikiUrl = '';
  const authorQueryUrl = oaAuthorIdUrl
    ? `https://api.openalex.org/authors/${encodeURIComponent(oaAuthorIdUrl.split('/').pop() || '')}?mailto=papermentor@example.org`
    : orcid
      ? `https://api.openalex.org/authors/https://orcid.org/${encodeURIComponent(orcid)}?mailto=papermentor@example.org`
      : '';

  if (authorQueryUrl) {
    const author = await fetchJsonSafe(authorQueryUrl);
    if (author?.id) {
      openAlexId = String(author.id).split('/').pop();
      pushLink('OpenAlex 学者主页', String(author.id));
      if (author.summary_stats?.h_index !== undefined) hIndex = Number(author.summary_stats.h_index);
      if (typeof author.cited_by_count === 'number') citedByCount = author.cited_by_count;
      if (typeof author.works_count === 'number') worksCount = author.works_count;
      if (author.ids?.wikipedia) wikiUrl = String(author.ids.wikipedia);
      if (!orcid && author.orcid) {
        const m = String(author.orcid).match(/\d{4}-\d{4}-\d{4}-\d{3}[\dX]/i);
        if (m) orcid = m[0];
      }
      if (Array.isArray(author.topics)) {
        researchTopics = author.topics
          .slice(0, 4)
          .map((t: any) => String(t?.display_name || '').trim())
          .filter(Boolean);
      }
      if (Array.isArray(author.affiliations)) {
        const affItems = author.affiliations.slice(0, 4);
        for (const af of affItems) {
          const instName = af?.institution?.display_name;
          const yrs: number[] = Array.isArray(af?.years) ? af.years : [];
          if (instName) {
            if (!affiliation) affiliation = String(instName);
            const yrSpan = yrs.length > 0 ? ` (${Math.min(...yrs)}–${Math.max(...yrs)})` : '';
            bioHighlights.push(`曾/现任教或就职于 ${instName}${yrSpan}`);
          }
        }
      }
    }
  }

  // 3. ORCID Public API for bio & personal/lab URLs
  if (orcid) {
    pushLink(`ORCID (${orcid})`, `https://orcid.org/${orcid}`);
    const [person, employments] = await Promise.all([
      fetchJsonSafe(`https://pub.orcid.org/v3.0/${orcid}/person`),
      fetchJsonSafe(`https://pub.orcid.org/v3.0/${orcid}/employments`),
    ]);
    const bioContent = person?.biography?.content;
    if (typeof bioContent === 'string' && bioContent.trim()) {
      bioHighlights.unshift(bioContent.trim().replace(/\s+/g, ' ').slice(0, 220));
    }
    const rUrls: any[] = person?.['researcher-urls']?.['researcher-url'] || [];
    for (const u of rUrls.slice(0, 3)) {
      const label = String(u?.['url-name'] || '课题组/个人主页').trim();
      const value = String(u?.url?.value || '').trim();
      if (value) pushLink(label, value);
    }
    const empGroups: any[] = employments?.['affiliation-group'] || [];
    for (const g of empGroups.slice(0, 3)) {
      const s = g?.summaries?.[0]?.['employment-summary'];
      const org = s?.organization?.name;
      const role = s?.['role-title'];
      const startY = s?.['start-date']?.year?.value;
      const endY = s?.['end-date']?.year?.value || '至今';
      if (org) {
        const line = `${role ? role + '，' : ''}${org}${startY ? ` (${startY}–${endY})` : ''}`;
        if (!bioHighlights.some((b) => b.includes(org))) {
          bioHighlights.push(line);
        }
      }
    }
  }

  // 4. Wikipedia portrait photo if available
  if (wikiUrl) {
    pushLink('Wikipedia 简介', wikiUrl);
    const titleSlug = wikiUrl.split('/wiki/').pop();
    if (titleSlug) {
      const wikiSum = await fetchJsonSafe(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${titleSlug}`
      );
      if (wikiSum?.thumbnail?.source) {
        photoUrl = String(wikiSum.thumbnail.source);
        photoDataUrl = await fetchImageUrlToDataUrl(photoUrl);
      }
    }
  }

  // Always provide Google Scholar search link as universal CV discovery link
  pushLink(
    'Google Scholar 检索',
    `https://scholar.google.com/scholar?q=${encodeURIComponent(name + (affiliation ? ' ' + affiliation : ''))}`
  );

  if (bioHighlights.length === 0) {
    bioHighlights.push(
      affiliation
        ? `现任/所属机构：${affiliation}，为本文通讯作者。`
        : '本文通讯作者（可点击右侧链接查看完整学术履历与代表作）。'
    );
  }

  if (!photoDataUrl) {
    photoDataUrl = generateAuthorMonogramSvgDataUrl(name, themeAccent, themePrimary);
  }

  return {
    name,
    affiliation,
    email,
    orcid,
    openAlexId,
    hIndex,
    citedByCount,
    worksCount,
    researchTopics,
    bioHighlights: bioHighlights.slice(0, 5),
    profileLinks: profileLinks.slice(0, 5),
    photoUrl,
    photoDataUrl,
  };
}
