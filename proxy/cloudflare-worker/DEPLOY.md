# PaperMentor 免 Key 体验代理部署指南（5 分钟零成本）

将你的 DeepSeek API Key（以及可选的 Gemini / OpenRouter / OpenAI Key）托管在 Cloudflare Workers 的加密 Secret 中，这样别人安装你打包的插件 `.zip` 时**无需填写任何 API Key**，即可免费试用 **3 篇论文**（同一篇论文内反复点击全文概览、逐段精讲、图表解析、方法拆解、PPT 导出均只算 **1 篇**），超过 3 篇后可通过**内测/订阅授权码**或**自填 API Key**继续使用。

> **安全原则**：绝对不要把任何真实 API Key 写进插件代码或 `dist/` 打包目录中！所有 Key 只保存在 Cloudflare Worker Secrets 里。

---

## 方式一：Cloudflare 网页控制台直接粘贴（推荐，免装 CLI）

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/)（免费账号即可，每天 10 万次请求额度）。
2. 左侧菜单点击 **Workers & Pages** → **Create** → **Create Worker**。
3. 名称填 `papermentor-proxy`，点击 **Deploy**。
4. 点击 **Edit code**，将本目录下的 `worker.js` 全文复制粘贴覆盖进去，点击右上角 **Deploy**。
5. 返回 Worker 详情页，打开 **Settings → Variables and Secrets**，添加以下 **Secret**（类型选 *Secret* 加密保存）：
   - `DEEPSEEK_API_KEY`（必填）：你的 DeepSeek API Key（如 `sk-...`）
   - `BETA_PASSCODES`（推荐）：逗号分隔的内测/VIP 授权码（例如 `PM2026,BIO-LAB-01`）
   - `FREE_PAPER_LIMIT`（可选，Plaintext）：每人免费体验论文篇数，默认 `3`
   - `DAILY_MAX_REQUESTS`（可选，Plaintext）：全站每日最大请求次数熔断阈值，默认 `500`
   - 可选多模型路由 Key（填了自动生效，不填自动回退 DeepSeek）：
     - `GEMINI_API_KEY`：请求 `gemini-2.5-flash` / `gemini-2.5-pro` 时走 Google 原生 OpenAI 兼容端点（支持电镜/WB/散点图直接视觉看图）
     - `OPENROUTER_API_KEY`：请求 `claude-*` 或 `vendor/model` 时走 OpenRouter
     - `OPENAI_API_KEY`：请求 `gpt-*` / `o3*` 时走 OpenAI 官方
6. **（强烈推荐）绑定 KV 实现永久记住已用篇数**：
   - 左侧菜单 **Storage & Databases → Workers KV → Create a namespace**，名称填 `PM_QUOTA_KV`。
   - 回到 Worker → **Settings → Bindings → Add → KV namespace**：Variable name 填 `PM_QUOTA_KV`，选择刚才创建的命名空间并保存。
   - *注：不绑定 KV 也能立刻测试，只是试用计数会暂存在 Worker 内存中（实例重启后重置）。*
7. 验证部署成功：浏览器打开 `https://<你的子域名>.workers.dev/v1/health`，看到 `"ok": true` 和 `"deepseek": true` 即大功告成！

---

## 方式二：命令行 `wrangler` 一键部署

```bash
cd proxy/cloudflare-worker
npx wrangler login
npx wrangler deploy
npx wrangler secret put DEEPSEEK_API_KEY
npx wrangler secret put BETA_PASSCODES
# 可选：绑定 KV 持久化
npx wrangler kv:namespace create PM_QUOTA_KV
# 把输出的 id 填入 wrangler.toml 的 [[kv_namespaces]] 后再次 npx wrangler deploy
```

---

## 打包「免 Key 内测版」发给朋友/同门

拿到 Worker 域名（如 `https://papermentor-proxy.yourname.workers.dev`）后，在项目根目录执行：

```bash
PM_PROXY_URL=https://papermentor-proxy.yourname.workers.dev npm run pack:beta
```

该命令会：
1. 在构建时预置你的代理地址（**零 API Key 写入包内**）。
2. 自动将 `dist/` 打包为 `release/PaperMentor-v0.5-beta.zip`。

把 `.zip` 发给测试者，对方只需：
1. 解压压缩包。
2. Chrome 打开 `chrome://extensions/` → 打开右上角「开发者模式」→ 「加载已解压的扩展程序」→ 选择解压后的文件夹。
3. 打开任意 Nature / Cell / PubMed / PNAS 论文页面，直接点击分析，即可**免 Key 免费体验 3 篇**！

---

## 进阶：如何通过 KV 动态发放带过期时间的订阅码？

在 Cloudflare KV (`PM_QUOTA_KV`) 中添加如下键值对即可立即生效（无需重新部署 Worker）：

- **Key**：`license:VIP-Q-8899`
- **Value**：
```json
{
  "active": true,
  "tier": "quarter",
  "label": "季付会员（至 2027-03-21）",
  "expiresAt": "2027-03-21T23:59:59Z"
}
```

对于终身买断码，省略 `expiresAt` 字段即可。
