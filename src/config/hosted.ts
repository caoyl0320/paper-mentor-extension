declare const __PM_DEFAULT_PROXY_URL__: string;

/**
 * Optional proxy URL baked in at build time via `PM_PROXY_URL=https://... npm run build`
 * or `PM_PROXY_URL=https://... npm run pack:beta`.
 * Zero API keys are ever embedded in the extension bundle.
 */
export const DEFAULT_HOSTED_PROXY_URL: string =
  typeof __PM_DEFAULT_PROXY_URL__ === 'string'
    ? __PM_DEFAULT_PROXY_URL__.trim().replace(/\/+$/, '')
    : '';

export const DEFAULT_FREE_PAPER_LIMIT = 3;

export interface HostedModelOption {
  id: string;
  label: string;
  badge: string;
}

export const HOSTED_MODEL_OPTIONS: HostedModelOption[] = [
  { id: 'deepseek-chat', label: 'DeepSeek Chat（默认 · 极速高性价比）', badge: '默认' },
  { id: 'deepseek-reasoner', label: 'DeepSeek Reasoner（深度逻辑推理）', badge: '推理' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash（多模态看图 · 需代理已配置）', badge: '视觉' },
];

export interface SubscriptionPlan {
  id: 'quarter' | 'half_year' | 'year' | 'lifetime';
  name: string;
  price: string;
  desc: string;
  highlight?: boolean;
}

export const SUBSCRIPTION_PLANS: SubscriptionPlan[] = [
  { id: 'quarter', name: '季付版', price: '¥49', desc: '3 个月无限论文精读 + PPT 导出' },
  { id: 'half_year', name: '半年版', price: '¥88', desc: '约 ¥14.6/月 · 课题攻坚推荐' },
  { id: 'year', name: '年付版', price: '¥148', desc: '约 ¥12.3/月 · 含视觉看图优先', highlight: true },
  { id: 'lifetime', name: '终身买断', price: '¥298', desc: '早鸟限量 · 永久解锁全版本更新' },
];

export const EXTENSION_VERSION = '0.7.0';

/**
 * Centralized external links for membership renewal, user feedback, and public download page.
 * Replace these URLs with your own payment link (爱发电/微信小店/Stripe) or questionnaire when ready.
 */
export const SUPPORT_LINKS = {
  renewalUrl: 'https://github.com/caoyl0320/paper-mentor-extension/releases/tag/v0.7.0',
  feedbackUrl: 'https://github.com/caoyl0320/paper-mentor-extension/issues/new',
  downloadPageUrl: 'https://github.com/caoyl0320/paper-mentor-extension/releases/tag/v0.7.0',
  contactText: 'PaperMentor 反馈与授权支持：https://github.com/caoyl0320/paper-mentor-extension/issues',
};

