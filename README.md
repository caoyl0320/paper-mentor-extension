# 🧬 PaperMentor 研读导师 v0.4 · 智能学术PPT与机制图全能版

> **“从英文顶刊极限消化到组会高水准汇报一步到位：保留划词持久化笔记、审稿/SI/原始数据解析与语音导师，全新加入主图+高频附图亮点提炼、PubMed 关联背景文献综述、BioRender 风卡通机制图与逐页演讲备注一键生成 `.pptx`。”**

> [!NOTE]
> **四版本独立并存说明（绝不覆盖旧版）**：
> | 分支 | 版本 | 核心定位 |
> | :--- | :--- | :--- |
> | `main` | `v0.1.0` | 基础精读 MVP（全局骨架 + 逐段带读 + 高清大图逐子图精讲 + 组会提纲导出） |
> | `v0.2-voice-mentor` | `v0.2.0` | 语音导师伴读版（实时语音问答 + 视线划词感知 + 秒级滚屏定位） |
> | `v0.3-notes-attachments` | `v0.3.0` | 高亮笔记与审稿附件版（持久化多色划线备注 + 透明审稿意见/SI PDF/Source Data XLSX 本地解析） |
> | **`v0.4-ppt-generator`（本分支）** | **`v0.4.0`** | **智能学术 PPT 与机制图全能版（完整保留 v0.1~v0.3，新增主/附图全覆盖、PubMed 背景文献汇总、BioRender 风机制卡通图、逐页演讲备注与标准 `.pptx` 导出）** |

---

## ✨ v0.4 核心新特性：🎞️ 智能学术 PPT 工作台

1. **三套高级学术配色主题 + 16:9 沉浸式交互预览**
   * 内置 **深蓝顶刊 (`navy`)**、**生科青绿 (`emerald`)**、**极简灰白 (`minimal`)** 三种简洁学术风格。
   * 侧边栏直接逐页切换预览，支持直接在预览区微调 **结论式标题 (Action Title)**、**核心要点** 与 **演讲备注**，自动同步写入导出的 `.pptx`。
2. **背景综述与真实文献自动检索（零编造）**
   * 自动抽取原文 `References`（优先提取引言核心引用），并结合论文标题通过 **NCBI PubMed E-utilities** 实时检索关联背景文献。
   * 背景页严格基于真实检索到的文献列表生成要点与支撑依据，绝不虚构 DOI 或文献编号。
3. **BioRender 风格双机制卡通示意图（SVG 矢量预览 + 2000×950 高清 PNG 嵌入）**
   * 自动生成 **「科学假设与背景推演模式图」** 与 **「全文 Working Model 核心机制模式图」**，内置 10 种生物医学矢量图元（细胞膜脂质双分子层、细胞核、DNA 双螺旋、蛋白复合体、膜受体、线粒体、囊泡外泌体、病毒微生物、化学小分子、通路循环）。
4. **全主图 + 高频关联附图亮点精炼（分批 LLM 防截断）**
   * 收录论文**全部主图 (`Fig. 1..N`)** 与正文高频关联的 **Extended Data / Supplementary Figures**（自动解析 HTML 附图及 Supplementary PDF 图注与高质量页面渲染）。
   * 采用 Canvas PNG 转码消除 WebP/AVIF 在 PowerPoint / WPS 中的兼容问题，按原图纵横比等比嵌入，不拉伸变形。
5. **逐页演讲备注 (`Speaker Notes`) + 导师 TTS 试听示范**
   * **每一页均生成 200~320 字自然流利中文口播备注**，通过 `slide.addNotes()` 原生写入 `.pptx` 演讲者备注栏，在 PowerPoint / WPS 演示者视图直接可用，并支持侧边栏点击 **「🔊 试听示范」** 朗读。

---

## 🚀 安装与体验 v0.4（电脑无需装 Node.js）

1. 点击本分支页面右上角绿色 **`<> Code`** → **`Download ZIP`**，解压到一个**新文件夹**（例如 `paper-mentor-v0.4`）；或执行：
   ```bash
   git clone -b v0.4-ppt-generator https://github.com/caoyl0320/paper-mentor-extension.git paper-mentor-v0.4
   ```
2. Chrome 打开 `chrome://extensions/` → 开启 **「开发者模式」** → **「加载已解压的扩展程序」** → 选中解压文件夹内的 **`dist`**（名称显示为 `PaperMentor 研读导师 v0.4`）。
3. 打开测试文献（[Nature Communications `s41467-026-69375-3`](https://www.nature.com/articles/s41467-026-69375-3)）：
   * 点击侧边栏 **「🎞️ PPT生成」** 页签 → 选择视觉主题 → 点击 **「✨ 一键生成完整学术 PPT」**。
   * 生成完成后可逐页查看背景文献综述、两张机制卡通图、全部主图/高频附图页与 **演讲备注**（可点击 **「🔊 试听示范」**）。
   * 点击 **「⬇️ 导出 .pptx 文件」**，用 PowerPoint / WPS / Keynote 打开即可查看高清图文排版与每页底部备注栏口播词。

---

## 🛠️ 开发者构建与测试

```bash
npm install
npx tsc --noEmit  # TypeScript 严格类型检查
npm test          # 运行期刊 DOM、引用提取、PubMed XML、机制卡通 SVG、PPTX(含 notesSlide) 全链路测试
npm run build     # 编译双格式产物与 pdf.worker.mjs 到 dist/
```
