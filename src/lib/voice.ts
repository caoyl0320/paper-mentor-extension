// Browser-native Speech-to-Text (Web Speech API) and Streaming Text-to-Speech (speechSynthesis)

export interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

export interface SpeechRecognitionResultListLike {
  length: number;
  [index: number]: SpeechRecognitionResultLike;
}

export interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: SpeechRecognitionResultListLike;
}

export interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export async function checkMicPermissionState(): Promise<'granted' | 'prompt' | 'denied' | 'unknown'> {
  try {
    if (!navigator.permissions?.query) return 'unknown';
    const status = await navigator.permissions.query({
      name: 'microphone' as PermissionName,
    });
    return status.state;
  } catch {
    return 'unknown';
  }
}

export function openMicPermissionPopup(): void {
  const url = chrome.runtime.getURL('mic-permission.html');
  if (chrome.windows?.create) {
    chrome.windows
      .create({
        url,
        type: 'popup',
        width: 460,
        height: 360,
      })
      .catch(() => {
        chrome.tabs?.create({ url });
      });
  } else {
    chrome.tabs?.create({ url });
  }
}

export interface VoiceRecognizerOptions {
  lang?: 'zh-CN' | 'en-US';
  autoSubmitOnSilence?: boolean;
  silenceDelayMs?: number;
  onTranscript: (combinedText: string, isFinalChunk: boolean) => void;
  onAutoSubmit?: (finalText: string) => void;
  onStateChange?: (listening: boolean) => void;
  onPermissionNeeded?: () => void;
  onError?: (message: string) => void;
}

export class VoiceRecognizer {
  private recognition: SpeechRecognitionLike | null = null;
  private listening = false;
  private seedText = '';
  private finalTranscript = '';
  private interimTranscript = '';
  private silenceTimer: number | null = null;
  private autoSubmitted = false;
  private manualStop = false;

  public lang: 'zh-CN' | 'en-US';
  public autoSubmitOnSilence: boolean;
  public silenceDelayMs: number;
  private opts: VoiceRecognizerOptions;

  constructor(opts: VoiceRecognizerOptions) {
    this.opts = opts;
    this.lang = opts.lang || 'zh-CN';
    this.autoSubmitOnSilence = opts.autoSubmitOnSilence ?? true;
    this.silenceDelayMs = opts.silenceDelayMs ?? 1800;
  }

  public isListening(): boolean {
    return this.listening;
  }

  public getCurrentText(): string {
    const parts = [this.seedText, this.finalTranscript, this.interimTranscript]
      .map((s) => s.trim())
      .filter(Boolean);
    return parts.join(' ').trim();
  }

  private clearSilenceTimer() {
    if (this.silenceTimer !== null) {
      window.clearTimeout(this.silenceTimer);
      this.silenceTimer = null;
    }
  }

  private scheduleSilenceAutoSubmit() {
    this.clearSilenceTimer();
    if (!this.autoSubmitOnSilence || !this.listening) return;
    const text = this.getCurrentText();
    if (!text) return;

    this.silenceTimer = window.setTimeout(() => {
      const readyText = this.getCurrentText();
      if (readyText && this.listening && !this.autoSubmitted) {
        this.autoSubmitted = true;
        this.stop();
        this.opts.onAutoSubmit?.(readyText);
      }
    }, this.silenceDelayMs);
  }

  public start(seedText = ''): boolean {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      this.opts.onError?.('当前浏览器不支持 Web Speech 语音识别，请使用 Chrome 或 Edge 浏览器。');
      return false;
    }

    if (this.listening) {
      this.stop();
    }

    this.seedText = seedText.trim();
    this.finalTranscript = '';
    this.interimTranscript = '';
    this.autoSubmitted = false;
    this.manualStop = false;

    const rec = new Ctor();
    rec.lang = this.lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      this.listening = true;
      this.opts.onStateChange?.(true);
    };

    rec.onresult = (event) => {
      let finals = '';
      let interims = '';
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        const txt = res[0]?.transcript || '';
        if (res.isFinal) {
          finals += txt;
        } else {
          interims += txt;
        }
      }
      this.finalTranscript = finals;
      this.interimTranscript = interims;
      const combined = this.getCurrentText();
      this.opts.onTranscript(combined, !interims && Boolean(finals));
      this.scheduleSilenceAutoSubmit();
    };

    rec.onerror = (ev) => {
      this.clearSilenceTimer();
      this.listening = false;
      this.opts.onStateChange?.(false);

      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        this.opts.onPermissionNeeded?.();
        this.opts.onError?.('尚未开启麦克风权限，请先在弹出的窗口中点击「允许」授权麦克风。');
        return;
      }
      if (ev.error === 'aborted' && this.manualStop) {
        return;
      }
      if (ev.error === 'no-speech') {
        this.opts.onError?.('未检测到语音输入，请靠近麦克风再试一次。');
        return;
      }
      if (ev.error === 'network') {
        this.opts.onError?.('语音识别服务网络受限（Chrome 原生语音识别需连接谷歌语音服务，若当前网络受限可直接打字或使用外部语音输入法提问）。');
        return;
      }
      this.opts.onError?.(`语音识别出现错误：${ev.error}`);
    };

    rec.onend = () => {
      this.clearSilenceTimer();
      const wasListening = this.listening;
      this.listening = false;
      if (wasListening) {
        this.opts.onStateChange?.(false);
      }
    };

    this.recognition = rec;
    try {
      rec.start();
      return true;
    } catch (err) {
      this.listening = false;
      this.opts.onStateChange?.(false);
      this.opts.onError?.(`无法启动麦克风收音：${String(err)}`);
      return false;
    }
  }

  public stop() {
    this.manualStop = true;
    this.clearSilenceTimer();
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // Ignore stop errors if already ended
      }
      this.recognition = null;
    }
    if (this.listening) {
      this.listening = false;
      this.opts.onStateChange?.(false);
    }
  }
}

export function cleanTextForSpeech(markdown: string): string {
  if (!markdown) return '';
  let text = markdown;
  // Strip any leading locate header if present
  text = text.replace(/^\[\[LOCATE\s*:[\s\S]*?\]\]\s*/i, '');
  // Replace fenced code blocks
  text = text.replace(/```[\s\S]*?```/g, ' 代码片段。 ');
  // Strip markdown images
  text = text.replace(/!\[[^\]]*\]\([^)]+\)/g, '');
  // Keep link label, drop URL
  text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  // Strip bare URLs
  text = text.replace(/https?:\/\/\S+/g, '');
  // Strip headings, blockquotes, list markers, hr
  text = text.replace(/^#{1,6}\s+/gm, '');
  text = text.replace(/^>\s?/gm, '');
  text = text.replace(/^[-*+]\s+/gm, '');
  text = text.replace(/^---+$/gm, '');
  // Strip bold/italic/code markers
  text = text.replace(/\*\*([^*]+)\*\*/g, '$1');
  text = text.replace(/\*([^*\n]+)\*/g, '$1');
  text = text.replace(/__([^_]+)__/g, '$1');
  text = text.replace(/`([^`]+)`/g, '$1');
  // Make figure and paragraph shorthand natural for speech
  text = text.replace(/\bFigs?\.\s*/g, 'Figure ');
  text = text.replace(/\[?pm-p-(\d+)\]?/gi, '第$1段');
  text = text.replace(/\bP(\d+)\b/g, '第$1段');
  // Collapse excess whitespace
  text = text.replace(/\s+/g, ' ').trim();
  return text;
}

export class StreamingTtsSpeaker {
  private spokenRawOffset = 0;
  private activeQueueCount = 0;
  private isEnabled = true;
  private rate = 1.15;
  private preferredVoice: SpeechSynthesisVoice | null = null;
  private onSpeakingChange?: (speaking: boolean) => void;

  constructor(options?: {
    enabled?: boolean;
    rate?: number;
    onSpeakingChange?: (speaking: boolean) => void;
  }) {
    this.isEnabled = options?.enabled ?? true;
    this.rate = options?.rate ?? 1.15;
    this.onSpeakingChange = options?.onSpeakingChange;
    this.initVoiceSelection();
  }

  private initVoiceSelection() {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const pick = () => {
      const voices = window.speechSynthesis.getVoices();
      if (!voices.length) return;
      this.preferredVoice =
        voices.find((v) => /zh[-_]CN/i.test(v.lang) && /(Xiaoxiao|Yunxi|Natural|Google|Microsoft)/i.test(v.name)) ||
        voices.find((v) => /zh[-_]CN/i.test(v.lang)) ||
        voices.find((v) => v.lang.toLowerCase().startsWith('zh')) ||
        null;
    };
    pick();
    window.speechSynthesis.onvoiceschanged = pick;
  }

  public setEnabled(enabled: boolean) {
    this.isEnabled = enabled;
    if (!enabled) this.stop();
  }

  public setRate(rate: number) {
    this.rate = Math.min(2.0, Math.max(0.7, rate));
  }

  public isSpeaking(): boolean {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
    return this.activeQueueCount > 0 || window.speechSynthesis.speaking;
  }

  public resetStreamCursor() {
    this.spokenRawOffset = 0;
  }

  public stop() {
    this.spokenRawOffset = 0;
    this.activeQueueCount = 0;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    this.onSpeakingChange?.(false);
  }

  public feedStream(rawDisplayMarkdown: string, isDone: boolean) {
    if (!this.isEnabled) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

    const pending = rawDisplayMarkdown.slice(this.spokenRawOffset);
    if (!pending) return;

    if (isDone) {
      this.spokenRawOffset = rawDisplayMarkdown.length;
      const cleaned = cleanTextForSpeech(pending);
      if (cleaned) {
        this.enqueueSentencesSplitByLimit(cleaned);
      }
      return;
    }

    // Look for safe sentence terminators inside pending slice
    let cutRelative = -1;
    const terminatorRegex = /[。！？；\n]|(?<!Fig|Figs|et al|e\.g|i\.e|vs|Dr|Prof|\d)\.\s/g;
    let m: RegExpExecArray | null;
    while ((m = terminatorRegex.exec(pending)) !== null) {
      const candidateEnd = m.index + m[0].length;
      if (candidateEnd >= 12) {
        cutRelative = candidateEnd;
      }
    }

    if (cutRelative > 0) {
      const chunk = pending.slice(0, cutRelative);
      this.spokenRawOffset += cutRelative;
      const cleaned = cleanTextForSpeech(chunk);
      if (cleaned) {
        this.enqueueSentencesSplitByLimit(cleaned);
      }
    }
  }

  public speakFull(markdown: string) {
    this.stop();
    const cleaned = cleanTextForSpeech(markdown);
    if (!cleaned) return;
    this.enqueueSentencesSplitByLimit(cleaned);
  }

  private enqueueSentencesSplitByLimit(text: string) {
    // Keep each utterance under ~180 chars so Chrome speechSynthesis never stalls on long chunks
    const rawParts = text.split(/(?<=[。！？；.!?\n])\s*/).filter(Boolean);
    const chunks: string[] = [];
    let buffer = '';
    for (const part of rawParts) {
      if ((buffer + part).length > 160 && buffer) {
        chunks.push(buffer.trim());
        buffer = part;
      } else {
        buffer += (buffer ? ' ' : '') + part;
      }
    }
    if (buffer.trim()) chunks.push(buffer.trim());

    for (const chunk of chunks) {
      this.enqueueUtterance(chunk);
    }
  }

  private enqueueUtterance(text: string) {
    if (!text) return;
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'zh-CN';
    utter.rate = this.rate;
    if (this.preferredVoice) {
      utter.voice = this.preferredVoice;
    }

    this.activeQueueCount++;
    this.onSpeakingChange?.(true);

    const handleEnd = () => {
      this.activeQueueCount = Math.max(0, this.activeQueueCount - 1);
      if (this.activeQueueCount === 0 && !window.speechSynthesis.speaking) {
        this.onSpeakingChange?.(false);
      }
    };

    utter.onend = handleEnd;
    utter.onerror = handleEnd;

    window.speechSynthesis.speak(utter);
  }
}
