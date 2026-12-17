# 🧬 PaperMentor 研读导师 · AI 论文极限消化 Chrome 插件

> **让看英文顶刊不再是“生硬机翻 + 来回点大图”，而是“博士生导师坐在一旁带你逐段、逐子图把科研逻辑揉碎消化到极限”。**

专为生命科学及理工科本科生、研究生打造。无需下载 PDF 再来回切换窗口上传，直接在 Chrome / Edge 打开期刊官网论文页即可一键展开侧边栏精读。

---

## ✨ 四大核心能力（MVP v0.1）

1. **🦴 30 秒全局骨架导读**
   - 一句话人话总结（TL;DR）、领域研究空白（Research Gap）、核心科学假说、实验技术路线图、关联到每张 Figure 的核心证据链、文章局限性与课题借鉴启发。
2. **📖 逐段“导师带读”拆解 + 网页双语内嵌批注**
   - 按 `核心正文` / `Abstract` / `Intro` / `Results` / `Discussion` / `Methods` 智能分类过滤。
   - 标注每段的**论证角色**（如*指出研究空白 / 核心实验结果 / 排他对照验证*）、**导师大白话精讲**、**A → B → C 逻辑推进链**与**生物学专业术语释义**。
   - 支持 **`📍 定位`** 一键高亮跳转左侧网页原文，或勾选 **`📌 嵌入网页正文对照读`** 将中文导师批注直接插入英文段落下方。
3. **🖼️ Figure 高清原图自动提取 + 逐子图 (Panel a/b/c...) 精讲**
   - 自动将期刊网页缩略图无损升级为**高清原图**（如 Nature `/lw685/` → `/full/`、Cell/ScienceDirect `_lrg.jpg`、bioRxiv `.large.jpg` 等）。
   - 支持在左侧宽屏网页一键弹出**可无级滚轮缩放 & 拖拽的高清原图检视器**，同时右侧侧边栏同屏展示 **Panel a / b / c... 逐子图实验分组、阴阳性对照逻辑、横纵坐标与结论拆解**。
   - **纯文本模型友好**：默认使用 **DeepSeek** 时，自动打包「完整子图图注 + 正文所有讨论该图的实验结果段落」进行深度图文联读；也支持随时在设置中开启 **Qwen-VL / Gemini / GPT-4o** 多模态像素直读。
4. **🎤 一键生成组会汇报 PPT 提纲讲稿 + Markdown 全文笔记导出**
   - 自动规划 8~10 页 Journal Club 组会 PPT（含每页配图建议、第一人称脱稿口述讲稿 + **导师最可能追问的 3 个刁钻问题与回答预案**）。
   - 内置**基于本文全文与图注的随时追问对话框**。
   - 一键下载或复制完整 `.md` 精读笔记（含高清图直链），无缝导入 **Obsidian / Notion / 思源笔记**。
   - **DOI 级本地缓存**：同一篇论文精读过的内容自动保存在本地浏览器，再次打开秒出，不重复消耗 Token。

---

## 📚 已优先适配的学术站点

- **Nature Portfolio / Springer Nature / BMC**（`nature.com`、`link.springer.com`、`biomedcentral.com`）
- **Cell Press**（`cell.com`）
- **ScienceDirect / Elsevier**（`sciencedirect.com`）
- **PubMed / PubMed Central**（`pmc.ncbi.nlm.nih.gov`、`pubmed.ncbi.nlm.nih.gov`）
- **PNAS**（`pnas.org`）、**EMBO Press**（`embopress.org`）、**Science**（`science.org`）、**eLife**（`elifesciences.org`）、**Wiley**（`onlinelibrary.wiley.com`）
- **bioRxiv / medRxiv**、**arXiv HTML / ar5iv** + 通用学术网页智能兜底解析

---

## 🚀 零门槛安装步骤（电脑无需安装 Node.js！）

仓库中已内置编译好的 **[`dist/`](./dist) 插件成品文件夹**，下载即可直接装进 Chrome / Edge：

### 第 1 步：下载代码到你电脑
- **方式 A（最简单，无需命令行）**：点击本仓库页面右上角绿色的 **`<> Code`** 按钮 → 点击 **`Download ZIP`** → 解压到你电脑任意固定文件夹（如桌面或文档目录）。
- **方式 B（使用 Git，后续更新只需 `git pull`）**：
  ```bash
  git clone https://github.com/caoyl0320/paper-mentor-extension.git
  ```

### 第 2 步：加载到 Chrome（或 Edge）浏览器
1. 打开 Chrome 浏览器，在地址栏输入 `chrome://extensions/` 并回车（Edge 浏览器输入 `edge://extensions/`）。
2. 打开页面右上角的 **「开发者模式」(Developer mode)** 开关。
3. 点击左上角的 **「加载已解压的扩展程序」(Load unpacked)**。
4. **注意：选中刚解压目录里面的 `dist` 文件夹**（不要选外层根目录，选里面包含 `manifest.json` 的那个 `dist` 文件夹）！
5. 点击浏览器右上角拼图图标 🧩，把 **PaperMentor 研读导师** 固定（Pin 📌）到工具栏。

### 第 3 步：填入你的 DeepSeek API Key 并实测
1. 打开测试文献（例如：[Nature Communications: PARP1-HPF1 structure and dynamics...](https://www.nature.com/articles/s41467-026-69375-3)）。
2. 点击网页右下角悬浮胶囊 **「🧬 AI 论文导师精读」**（或点击浏览器右上角插件图标）打开右侧精读面板。
3. 在弹出的 **「⚙️ 大模型 API 设置」** 中：
   - 服务商默认已选好 **DeepSeek 官方**（Base URL `https://api.deepseek.com`，模型 `deepseek-chat`）。
   - 粘贴你的 DeepSeek API Key（`sk-...`）→ 点击 **「🔌 测试连接」** → 点击 **「💾 保存设置」**。
4. 现在你可以直接体验：
   - 点击 **「✨ 一键生成导师全局导读」**
   - 切换到 **「📖 逐段带读」** 拆解 `Intro` / `Results`，并勾选 **「📌 嵌入网页正文对照读」**
   - 切换到 **「🖼️ 图表精讲」**（或直接点击网页里每张图上方的 `🔍 原地看高清大图` / `🧬 AI 逐子图精讲` 按钮）！

---

## 🛠️ 开发者二次开发指南（如需自己修改源码）

```bash
npm install
npm test        # 运行期刊 DOM 与高清图解析器自动化测试
npm run build   # 重新编译打包到 dist/
```
修改重新编译后，回到 `chrome://extensions/` 点击插件卡片上的刷新图标 🔄 即可生效。
