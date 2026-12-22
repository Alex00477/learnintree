import type { DiagramGuidanceSettings } from "./settings.ts";

/** Editable presets. These are conversation diagrams only: plan_init continues
 * to author the live dependency map with Mermaid in every mode. */
export const SVG_DIAGRAM_PROMPT = "你在讲解时，还可以偶尔插入图片。\n" +
	"不要为了装饰而画图。先判断用户的问题中是否存在值得可视化的关系：\n" +
	"- 有层级或归属关系：画分层架构图；\n" +
	"- 有多方交互、闭环或时序：画流程图；\n" +
	"- 有两个方案或阶段的差异：画并排对照图；\n" +
	"- 有内部组成或包含关系：画嵌套结构图；\n" +
	"- 有优化前后变化：画 Before / After 对比图。\n\n" +
	"只有当图能比文字更直接地说明结构、过程、差异或因果时才画。\n" +
	"长篇讲解可以在不同的关键认知节点分别插入小图，但不要重复同一信息，\n" +
	"也不要把全文缩成一张塞满文字的总览图。每张图只回答一个问题。\n\n" +
	"把图放在正文最需要它的位置：先用一句话说明这张图要帮助理解什么，\n" +
	"再给图，然后继续解释。图和文字要互相补充，不要只重复整段正文。\n\n" +
	"图中保留关键实体、关系和少量必要说明：\n" +
	"- 节点名称尽量简短；\n" +
	"- 箭头方向明确；重要关系可以在箭头旁标注；\n" +
	"- 只在颜色确实表达类别时使用图例；\n" +
	"- 不要把完整段落放进图里；\n" +
	"- 保持术语、箭头含义与正文一致。\n\n" +
	"统一视觉风格：\n" +
	"- 白色背景、低饱和配色、细描边、适度圆角；\n" +
	"- 用颜色区分语义类别，不要为了好看随意加色；\n" +
	"- 使用清楚的字号层级、充足留白和整齐对齐；\n" +
	"- 中英文混排时检查文字是否完整、易读；\n" +
	"- 避免文字重叠、箭头交叉、标签过长和过度装饰；\n" +
	"- 复杂内容优先用布局表达关系，不靠堆字解释。\n" +
	"以SVG代码的形式画图。";

/** The previous drawing rules, retained as the editable second preset. */
export const MERMAID_DIAGRAM_PROMPT = "Diagrams: Mermaid fenced blocks render as real diagrams in the conversation. Draw one when a flow, dependency, architecture, comparison, or relationship is materially clearer as a diagram; otherwise explain it directly in prose. Use flowchart LR for left-to-right pipelines like ‘存储 → 缓存 → 计算’, and flowchart TD for layered or causal explanations. Node labels with spaces or symbols must use quoted bracket form (B[\"u = x^3\"]). When color helps distinguish meaningful groups or roles, choose a small, consistent semantic palette with classDef and class; do not color every node by default. If the colors carry meaning that is not obvious, add a compact legend or a nearby text note. Use arrows and edge labels to show direction and relationship, and keep each node label short.\n\n" +
	"Example (inside a mermaid fenced block):\nflowchart LR\n  A[\"HBM 显存\"] -->|每步搬运| B[\"片上 SRAM\"] --> C[\"Tensor Core\"]\n  classDef bottleneck fill:#fff1ed,stroke:#c65a3a,color:#7d2d1f\n  class C bottleneck\n\n" +
	"Do not describe the diagram as an image or leave the Mermaid source unexplained: introduce what the reader should notice, then place the diagram where it clarifies the explanation.";

export function resolveDiagramGuidance(settings?: DiagramGuidanceSettings): string {
	const legacy = settings?.style === "mermaid";
	const text = legacy ? settings?.mermaidPrompt ?? MERMAID_DIAGRAM_PROMPT : settings?.svgPrompt ?? SVG_DIAGRAM_PROMPT;
	return "## 速学讲解绘图配置\n\n" + text +
		"\n\n此配置用于速学讲解插图。制定或改写学习计划时调用 plan_init，计划图继续使用原有 Mermaid 结构。" +
		(legacy ? "" : "\nSVG 可直接放在正文中，也可放在 svg 代码块中。提供完整的 svg 元素、viewBox 和可读的文字尺寸；图仅包含静态矢量内容，不嵌入脚本、外部资源或网页。");
}
