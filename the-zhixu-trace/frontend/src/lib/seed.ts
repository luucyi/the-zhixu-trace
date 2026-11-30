import type { DocumentRecord, WorkspaceData } from "./types";

const date = "2026-11-26T02:00:00.000Z";
const doc = (
  id: string,
  title: string,
  type: DocumentRecord["type"],
  collectionId: string,
  kind: DocumentRecord["kind"],
  tags: string[],
  paragraphs: string[],
  author: string,
  favorite = false,
): DocumentRecord => ({
  id,
  title,
  filename: `${title}.${type.toLowerCase()}`,
  versionId: `${id}-v1`,
  type,
  collectionId,
  kind,
  tags,
  author,
  status: "ready",
  pages: paragraphs.map((text, index) => ({ index, text })),
  createdAt: date,
  updatedAt: date,
  favorite,
  archived: false,
  size: paragraphs.join("").length * 3,
  demo: true,
});

export function createSeed(): WorkspaceData {
  return {
    schemaVersion: 1,
    collections: [
      {
        id: "ml",
        name: "机器学习",
        description: "从基本原理到模型实践，建立自己的理解。",
        color: "#a8d5bc",
      },
      {
        id: "research",
        name: "研究方法",
        description: "阅读、提问、验证。让研究过程可追溯。",
        color: "#bab0db",
      },
      {
        id: "knowledge",
        name: "知识管理",
        description: "把零散的信息，连接为可以生长的知识。",
        color: "#d3bb90",
      },
    ],
    documents: [
      doc(
        "attention",
        "注意力机制：从直觉到理解",
        "PDF",
        "ml",
        "文献",
        ["Transformer", "深度学习"],
        [
          "注意力机制\n\n本资料为界面演示编写的学习摘录，不是任何已发表论文的原文。\n\n注意力机制通过查询（Query）、键（Key）与值（Value）之间的关系，为输入中的不同位置分配权重。它使模型能够根据当前任务，关注更相关的信息。",
          "自注意力与多头注意力\n\n在自注意力中，查询、键和值来自同一个序列。缩放点积注意力将查询与键的点积除以键维度的平方根，再经过 softmax 获得权重，对值进行加权求和。\n\n多头注意力让模型在不同的表示子空间中计算注意力，再整合各个头的结果。注意力权重可以帮助观察模型行为，但不能直接等同于因果解释。",
          "学习问题\n\n注意力本身并不自动表达序列顺序，需要结合位置相关的信息。研究模型时，应区分结构设计、实验结果和对结果的解释。",
        ],
        "演示学习资料",
        true,
      ),
      doc(
        "gradient",
        "机器学习 · 梯度下降与优化",
        "PDF",
        "ml",
        "课程",
        ["优化算法", "课堂笔记"],
        [
          "梯度下降与优化\n\n本课程内容为演示资料。梯度下降沿损失函数梯度的反方向更新参数。学习率控制每次更新的步长，过大可能导致震荡，过小可能使收敛缓慢。",
          "批量与随机梯度下降\n\n批量梯度下降使用全部训练样本计算梯度；随机梯度下降使用单个样本；小批量梯度下降使用一组样本，在计算效率与梯度噪声之间取得平衡。\n\n动量方法积累历史梯度方向，自适应方法调整不同参数的更新尺度。选择优化器时，需要结合数据、模型与实验条件验证。",
        ],
        "演示课程资料",
      ),
      doc(
        "reading",
        "如何阅读一篇学术论文",
        "MD",
        "research",
        "资料",
        ["文献阅读", "研究方法"],
        [
          "# 如何阅读一篇学术论文\n\n本篇为演示方法笔记。第一遍阅读关注问题、方法与结论，判断论文是否与自己的问题相关。第二遍检查实验设计、对照条件与论证依据。\n\n记录时区分作者原始结论、自己的归纳与尚待验证的疑问。每一条重要结论都应能回到具体段落或图表。",
          "## 证据与边界\n\n阅读研究结论时，应检查样本范围、实验条件与评价指标。不同研究可能因为条件不同而得到不同结果。不要把局部实验结论直接推广到所有情形。",
        ],
        "知序示例",
        true,
      ),
      doc(
        "rag",
        "检索增强生成：证据与回答",
        "PDF",
        "knowledge",
        "文献",
        ["RAG", "可追溯"],
        [
          "检索增强生成\n\n本资料为演示学习摘录。检索增强生成（RAG）先从资料库中检索相关片段，再把片段提供给语言模型生成回答。检索质量和生成质量需要分别评估。",
          "引用并不自动等于查证\n\n为回答附上一个链接，并不能证明链接中的内容支持回答。可查证的系统需要保留文档版本、具体位置与引用摘录，并检查结论和证据的关系。\n\n当资料不足时，应明确说明无法根据当前资料回答；当来源冲突时，应呈现各自条件与证据。",
        ],
        "演示学习资料",
        true,
      ),
      doc(
        "zettel",
        "卡片笔记与双向关联",
        "TXT",
        "knowledge",
        "资料",
        ["笔记方法", "个人知识库"],
        [
          "卡片笔记与双向关联\n\n本篇为演示方法笔记。一条笔记围绕一个相对完整的想法展开，使用自己的语言表述，并保留必要出处。\n\n关联笔记时，说明两条想法为什么相关，比只添加链接更有帮助。个人想法与原始证据应该在界面中明确区分。",
        ],
        "知序示例",
      ),
    ],
    notes: [
      {
        id: "note-rag",
        title: "有引用，不代表有依据",
        body: "今天读到一个值得保留的提醒：\n\n> 引用的存在，只是查证的起点。\n\n做知识工具时，应该让使用者直接看到原文上下文，而不是只看到文献标题。\n\n**下一步**：比较“页级引用”和“段落级引用”的阅读体验。",
        kind: "想法",
        collectionId: "knowledge",
        citations: [
          {
            documentId: "rag",
            versionId: "rag-v1",
            pageIndex: 1,
            quote: "为回答附上一个链接，并不能证明链接中的内容支持回答。",
          },
        ],
        createdAt: date,
        updatedAt: date,
        revision: 1,
      },
      {
        id: "note-attention",
        title: "注意力权重可以解释模型吗？",
        body: "注意力权重展示了信息如何被加权，但这是否足以解释预测原因？\n\n需要进一步查找对照实验，区分相关性与因果关系。",
        kind: "疑问",
        collectionId: "ml",
        citations: [
          {
            documentId: "attention",
            versionId: "attention-v1",
            pageIndex: 1,
            quote: "注意力权重可以帮助观察模型行为，但不能直接等同于因果解释。",
          },
        ],
        createdAt: date,
        updatedAt: date,
        revision: 1,
      },
    ],
    settings: { name: "学习者", compact: false },
  };
}
