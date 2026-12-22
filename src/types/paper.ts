export type ProviderId =
  | 'deepseek'
  | 'qwen'
  | 'doubao'
  | 'openai_compat'
  | 'gemini';

export type UiFontFamily = 'sans' | 'serif' | 'sharp';
export type UiLineHeight = 'compact' | 'normal' | 'relaxed';

export interface LlmSettings {
  provider: ProviderId;
  apiKey: string;
  baseUrl: string;
  model: string;
  /** Optional multimodal vision model configuration for direct pixel inspection */
  enableVision: boolean;
  visionProvider: 'same' | 'qwen_vl' | 'gemini' | 'openai_compat';
  visionApiKey: string;
  visionBaseUrl: string;
  visionModel: string;
  /** v0.4 translation, Sci-Hub & journal metrics settings */
  translateTargetLang?: string;
  translateMode?: 'bilingual' | 'replace';
  sciHubMirror?: string;
  easyScholarKey?: string;
  /** v0.5 hosted zero-key proxy, 3-paper trial & license settings */
  authMode?: 'hosted_trial' | 'byok';
  hostedProxyUrl?: string;
  licenseCode?: string;
  hostedModel?: string;
  clientInstallId?: string;
  /** v0.7 typography & reading comfort settings */
  uiFontScale?: number; // 0.85 ~ 1.50, default 1.05
  uiFontFamily?: UiFontFamily;
  uiLineHeight?: UiLineHeight;
}

export interface PaperParagraph {
  id: string;
  index: number;
  sectionTitle: string;
  sectionCategory: 'abstract' | 'intro' | 'results' | 'discussion' | 'methods' | 'other';
  subHeading?: string;
  text: string;
  referencedFigures: string[]; // e.g., ["Fig. 1", "Fig. 2"]
}

export interface PaperFigure {
  id: string; // e.g. "Fig1"
  label: string; // e.g. "Fig. 1"
  number: string; // e.g. "1"
  title: string;
  caption: string; // Full detailed legend (Panel a, b, c...)
  thumbUrl: string;
  highResUrl: string;
  referencingParagraphIds: string[];
}

export type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink';

export interface PaperHighlightNote {
  id: string;
  cacheKey: string;
  paragraphId?: string;
  paragraphIndex?: number;
  sectionTitle?: string;
  startOffset: number;
  endOffset: number;
  exact: string;
  prefix: string;
  suffix: string;
  color: HighlightColor;
  note: string;
  createdAt: number;
  updatedAt: number;
  /** v0.4 PDF & cross-tab locate metadata */
  sourceType?: 'webpage' | 'pdf';
  sourceUrl?: string;
  attachmentId?: string;
  attachmentTitle?: string;
  pageNumber?: number;
}

export type AttachmentCategory =
  | 'peer_review'
  | 'source_data'
  | 'supplementary'
  | 'reporting_summary'
  | 'media'
  | 'code_data_repo';

export interface PaperAttachment {
  id: string;
  category: AttachmentCategory;
  title: string;
  url: string;
  fileType: 'pdf' | 'xlsx' | 'csv' | 'docx' | 'zip' | 'video' | 'html' | 'external';
  description?: string;
  parseSupported: boolean;
}

export interface DatabaseAccession {
  database: string;
  accession: string;
  url: string;
  context?: string;
}

export interface SpreadsheetSheetPreview {
  name: string;
  totalRows: number;
  totalCols: number;
  previewRows: string[][];
}

export interface ParsedAttachmentRecord {
  attachmentId: string;
  title: string;
  category: AttachmentCategory;
  fileType: PaperAttachment['fileType'];
  parsedAt: number;
  pageCount?: number;
  sheets?: SpreadsheetSheetPreview[];
  extractedText: string;
  truncated?: boolean;
  aiAnalysisMarkdown?: string;
}

export interface ExtractedPaper {
  cacheKey: string; // DOI or normalized URL
  url: string;
  hostname: string;
  publisher: string;
  journal: string;
  title: string;
  doi: string;
  authors: string[];
  publishedDate: string;
  abstractText: string;
  paragraphs: PaperParagraph[];
  figures: PaperFigure[];
  attachments: PaperAttachment[];
  accessions: DatabaseAccession[];
  dataAvailabilityText: string;
  codeAvailabilityText: string;
  peerReviewHtmlText: string;
  references: PaperReference[];
  correspondingAuthors?: CorrespondingAuthorInfo[];
  extractedAt: number;
}

export interface ParagraphAnalysis {
  paragraphId: string;
  role: string; // e.g. "指出研究空白", "核心实验结果", "机制推导"
  plainExplanation: string; // 大白话精讲
  logicChain: string; // 因果/实验逻辑链
  keyTerms: Array<{ term: string; meaning: string }>;
  takeaway: string; // 一句话核心记忆点
}

export interface ReadingContext {
  selectedText: string;
  selectedParagraphId?: string;
  visibleParagraphIds: string[];
  visibleFigureIds: string[];
  activeLightboxTitle?: string;
}

export interface VoiceChatTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  viaVoice?: boolean;
  contextSummary?: string;
  locatedParagraphIds?: string[];
  locatedFigureIds?: string[];
  openFigureId?: string;
}

export interface ReferenceSummaryCacheItem {
  summary: string;
  abstract?: string;
  abstractTranslation?: { lang: string; text: string };
  citedByCount?: number;
  source?: string; // 'OpenAlex' | 'PubMed' | 'Context'
  updatedAt: number;
}

export type SocraticFocusArea = 'all' | 'body' | 'figures' | 'methods' | 'attachments';

export interface SocraticQaItem {
  id: string;
  tag: string;
  question: string;
  socraticHint: string;
  suggestedAnswer: string;
  relatedRef?: string;
}

export interface SocraticQaCache {
  focus: SocraticFocusArea;
  items: SocraticQaItem[];
  generatedAt: number;
}

export type ZoteroNoteModuleKey =
  | 'overview'
  | 'paragraphs'
  | 'figures'
  | 'methods'
  | 'socratic'
  | 'annotations';

export interface PaperAnalysisCache {
  cacheKey: string;
  title: string;
  doi: string;
  url: string;
  updatedAt: number;
  overviewMarkdown?: string;
  paragraphs: Record<string, ParagraphAnalysis>;
  figures: Record<string, string>; // figureId -> markdown breakdown
  labMeetingMarkdown?: string;
  chatHistory: Array<{ role: 'user' | 'assistant'; content: string }>;
  voiceHistory?: VoiceChatTurn[];
  parsedAttachments?: Record<string, ParsedAttachmentRecord>;
  includeAttachmentsInQa?: boolean;
  pptDeck?: PptDeckSpec;
  methodsBreakdown?: MethodsBreakdownSpec;
  paragraphTranslations?: Record<string, { lang: string; text: string }>;
  figureCaptionTranslations?: Record<string, { lang: string; captionText: string; titleText?: string }>;
  referenceTranslations?: Record<string, { lang: string; text: string }>;
  referenceSummaries?: Record<string, ReferenceSummaryCacheItem>;
  socraticQaByFocus?: Partial<Record<SocraticFocusArea, SocraticQaCache>>;
}

export interface PaperReference {
  index: number;
  refId: string;
  rawText: string;
  title: string;
  firstAuthor?: string;
  journal?: string;
  year?: string;
  doi?: string;
  pmid?: string;
  url?: string;
  citedInIntro: boolean;
}

export interface RelatedLiteratureItem {
  id: string;
  source: 'paper_ref' | 'pubmed_search';
  title: string;
  authors?: string;
  journal?: string;
  year?: string;
  doi?: string;
  pmid?: string;
  url?: string;
  abstractSnippet?: string;
  citedInIntro?: boolean;
  relevanceTag?: string;
}

export type BioCartoonGlyph =
  | 'cell_membrane'
  | 'nucleus'
  | 'gene_dna'
  | 'protein_complex'
  | 'receptor_channel'
  | 'mitochondria'
  | 'vesicle_exosome'
  | 'microbe_virus'
  | 'small_molecule'
  | 'pathway_arrow_cycle';

export interface MechanismStageSpec {
  stepNumber: number;
  title: string;
  subtitle: string;
  glyph: BioCartoonGlyph;
  highlightColor?: string;
  keyEntities: string[];
  outcomeBadge: string;
}

export interface MechanismDiagramSpec {
  diagramKind: 'background_hypothesis' | 'final_working_model';
  title: string;
  subtitle: string;
  stages: MechanismStageSpec[];
  bottomTakeaway: string;
}

export type PptThemeId = 'navy' | 'emerald' | 'minimal';

export type PptSlideKind =
  | 'cover'
  | 'author_background'
  | 'paper_overview'
  | 'background_literature'
  | 'background_cartoon'
  | 'research_design'
  | 'main_figure'
  | 'supp_figure'
  | 'working_model_cartoon'
  | 'limitations_future'
  | 'closing_qa';

export interface PptLiteraturePoint {
  point: string;
  evidenceSummary: string;
  citationLabel: string;
  doiOrUrl?: string;
}

export interface PptSlideSpec {
  slideId: string;
  slideIndex: number;
  kind: PptSlideKind;
  sectionTag: string;
  actionTitle: string;
  subtitle?: string;
  bullets: string[];
  highlightCallout?: string;
  figureId?: string;
  figureLabel?: string;
  figureImageUrl?: string;
  figureDataUrl?: string;
  suppSourceTitle?: string;
  linkedMainFigureLabel?: string;
  legendSummaryPoints?: string[];
  literaturePoints?: PptLiteraturePoint[];
  diagramSpec?: MechanismDiagramSpec;
  authorProfile?: CorrespondingAuthorProfile;
  overviewQuadrants?: {
    progress: string[];
    conclusions: string[];
    methods: string[];
    limitations: string[];
  };
  speakerNotes: string;
}

export interface PptDeckSpec {
  deckTitle: string;
  subtitle: string;
  theme: PptThemeId;
  generatedAt: number;
  relatedLiterature: RelatedLiteratureItem[];
  slides: PptSlideSpec[];
  totalWordCount?: number;
}

/* ==================== v0.5: Corresponding Author & Methods Breakdown ==================== */

export interface CorrespondingAuthorInfo {
  name: string;
  email?: string;
  orcid?: string;
  affiliation?: string;
}

export interface CorrespondingAuthorProfile {
  name: string;
  affiliation?: string;
  email?: string;
  orcid?: string;
  openAlexId?: string;
  hIndex?: number;
  citedByCount?: number;
  worksCount?: number;
  researchTopics: string[];
  bioHighlights: string[];
  profileLinks: Array<{ label: string; url: string }>;
  photoUrl?: string;
  photoDataUrl?: string;
}

export interface MethodsReagentItem {
  category: string;
  name: string;
  sourceOrCatalog?: string;
  productUrl?: string;
  usage: string;
}

export interface MethodsDataItem {
  database: string;
  accession: string;
  description: string;
  url: string;
}

export interface MethodsInstrumentItem {
  name: string;
  versionOrModel?: string;
  purpose: string;
}

export interface MethodsSopModule {
  moduleName: string;
  steps: string[];
  keyParameters: string[];
  pitfalls?: string;
}

export interface MethodsBreakdownSpec {
  generatedAt: number;
  summary: string;
  reagents: MethodsReagentItem[];
  dataAvailability?: MethodsDataItem[];
  instrumentsAndSoftware: MethodsInstrumentItem[];
  sopSteps: MethodsSopModule[];
}

/* ==================== v0.4: Journal Metrics, Bookmarks & Citation Graph ==================== */

export interface JournalMetrics {
  journal: string;
  issn?: string;
  impactFactor?: number;
  ifSource: 'curated_jcr' | 'openalex_2yr' | 'easyscholar';
  jcrQuartile?: 'Q1' | 'Q2' | 'Q3' | 'Q4';
  casQuartile?: string;
  hIndex?: number;
  citedByCount?: number;
  oaPdfUrl?: string;
  resolvedDoi?: string;
  updatedAt: number;
}

export interface BookmarkFolder {
  id: string;
  name: string;
  createdAt: number;
}

export interface BookmarkedPaper {
  cacheKey: string;
  title: string;
  url: string;
  doi: string;
  journal: string;
  publishedDate?: string;
  folderId: string;
  impactFactor?: number;
  jcrQuartile?: string;
  casQuartile?: string;
  citedByCount?: number;
  oaPdfUrl?: string;
  addedAt: number;
  updatedAt: number;
}

export interface BookmarkStore {
  folders: BookmarkFolder[];
  papers: BookmarkedPaper[];
}

export interface CitationGraphNode {
  id: string;
  title: string;
  authors?: string;
  journal?: string;
  year?: string;
  doi?: string;
  pmid?: string;
  url: string;
  citedByCount: number;
  role: 'center' | 'reference' | 'citation';
}

export interface CitationGraphEdge {
  source: string;
  target: string;
}

export interface CitationGraphData {
  centerId: string;
  nodes: CitationGraphNode[];
  edges: CitationGraphEdge[];
  totalReferences: number;
  totalCitations: number;
  sourcesUsed: string[];
  fetchedAt: number;
}

export interface HostedQuotaInfo {
  ok: boolean;
  tier: 'trial' | 'licensed';
  freeLimit: number;
  papersUsed: number;
  papersRemaining: number;
  licenseValid: boolean;
  licenseLabel: string;
  dailyRequestsUsed: number;
  dailyMaxRequests: number;
}

