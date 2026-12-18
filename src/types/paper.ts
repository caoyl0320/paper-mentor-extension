export type ProviderId =
  | 'deepseek'
  | 'qwen'
  | 'doubao'
  | 'openai_compat'
  | 'gemini';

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
  | 'background_literature'
  | 'background_cartoon'
  | 'research_design'
  | 'main_figure'
  | 'supp_figure'
  | 'working_model_cartoon'
  | 'limitations_future';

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
  literaturePoints?: PptLiteraturePoint[];
  diagramSpec?: MechanismDiagramSpec;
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
