/** Agent 消息 Markdown 渲染（受控渲染 + rehype-sanitize 白名单，禁止未清洗 HTML）。 */
"use client";

import type { Schema } from "hast-util-sanitize";
import { memo } from "react";
import ReactMarkdown from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkGfm from "remark-gfm";

const sanitizeSchema: Schema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    "*": [...(defaultSchema.attributes?.["*"] ?? []), "style", "className", "class"],
    div: ["style", "className", "class"],
    span: ["style", "className", "class"],
    table: ["style", "className", "class"],
    td: ["colspan", "rowspan", "style", "class"],
    th: ["colspan", "rowspan", "style", "class"],
    img: ["src", "alt", "width", "height", "style", "class"],
    a: ["href", "target", "rel", "style", "class"],
  },
  tagNames: [
    ...(defaultSchema.tagNames ?? []),
    "div", "span", "table", "thead", "tbody", "tr", "td", "th",
    "details", "summary", "figure", "figcaption",
  ],
};

export const AgentMarkdown = memo(function AgentMarkdown({ children }: { children: string }) {
  return (
    <div className="typeset typeset-chat">
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeRaw, [rehypeSanitize, sanitizeSchema]]}>
        {children}
      </ReactMarkdown>
    </div>
  );
});
