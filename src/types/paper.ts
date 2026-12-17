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
}
