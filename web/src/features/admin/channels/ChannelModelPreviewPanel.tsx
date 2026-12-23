"use client";

import { type ChannelModelPreview, multipartSampleFileMeta } from "@leosa/shared/channels";
import { useTranslation } from "react-i18next";

import { CheckOutlined } from "@/components/ui/AppIcon";
import { Badge } from "@/components/ui/badge";

import { AdminAlert } from "../components/AdminAlert";
import { videoModeLabelOf } from "./channels-meta";

/** 渠道模型请求预览：端点、样例摘要、参考素材发送方式、校验提示与 JSON 请求体。 */
export function ChannelModelPreviewPanel({ preview }: { preview: ChannelModelPreview }) {
  const { t } = useTranslation();
  const sampleTitle = preview.videoMode
    ? String(
        t("admin.channels.previewPanel.sampleWithMode", {
          name: preview.modelName,
          label: videoModeLabelOf(t, preview.videoMode),
        }),
      )
    : String(t("admin.channels.previewPanel.sample", { name: preview.modelName }));
  const multipart = preview.format === "multipart";
  const textParts = multipart ? preview.parts.filter((part) => part.type === "text") : [];
  const fileParts = multipart ? preview.parts.filter((part) => part.type === "file") : [];
  const sampleBoundary = "----NoxreaSampleBoundary";

  return (
    <div className="space-y-2.5">
      <div className="flex items-start gap-2 rounded-lg border bg-muted/30 px-3 py-2">
        <Badge variant="outline" className="font-mono">
          {preview.method}
        </Badge>
        {multipart ? (
          <Badge variant="outline" className="font-mono">
            {t("admin.channels.previewPanel.multipartFormatBadge")}
          </Badge>
        ) : null}
        <span className="min-w-0 font-mono text-xs break-all">{preview.url}</span>
      </div>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs">
        <span className="text-[11px] font-medium text-muted-foreground">{sampleTitle}</span>
        <span className="min-w-0 font-mono break-all">{preview.sampleSummary || t("admin.channels.previewPanel.none")}</span>
      </div>
      {preview.refDeliverySummary ? (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs">
          <span className="text-[11px] font-medium text-muted-foreground">
            {t("admin.channels.previewPanel.refDelivery")}
          </span>
          <span className="min-w-0 font-mono break-all">{preview.refDeliverySummary}</span>
        </div>
      ) : null}
      {preview.warnings.length ? (
        <AdminAlert tone="warning" title={t("admin.channels.previewPanel.warningsTitle")} className="mb-0">
          <ul className="list-disc space-y-0.5 pl-4">
            {preview.warnings.map((warning, index) => (
              <li key={`${index}-${warning}`}>{warning}</li>
            ))}
          </ul>
        </AdminAlert>
      ) : (
        <div className="flex items-start gap-1.5 text-xs text-emerald-700 dark:text-emerald-300">
          <CheckOutlined className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {preview.videoMode
              ? t("admin.channels.previewPanel.okWithMode")
              : t("admin.channels.previewPanel.ok")}
          </span>
        </div>
      )}
      {multipart ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs">
            <span className="text-[11px] font-medium text-muted-foreground">
              {t("admin.channels.previewPanel.multipartTitle")}
            </span>
            <span className="font-mono text-[11px] text-muted-foreground">
              {t("admin.channels.previewPanel.multipartPartCounts", {
                text: textParts.length,
                file: fileParts.length,
              })}
            </span>
          </div>
          <div className="scrollbar-ui max-h-[260px] overflow-auto rounded-lg border">
            <table className="w-full border-collapse text-left text-[11px]">
              <thead className="sticky top-0 bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-2.5 py-1.5 font-medium">{t("admin.channels.previewPanel.multipartColumnName")}</th>
                  <th className="px-2.5 py-1.5 font-medium">{t("admin.channels.previewPanel.multipartColumnType")}</th>
                  <th className="px-2.5 py-1.5 font-medium">{t("admin.channels.previewPanel.multipartColumnValue")}</th>
                </tr>
              </thead>
              <tbody>
                {preview.parts.map((part, index) => {
                  const meta = part.type === "file" ? multipartSampleFileMeta(part.source) : null;
                  return (
                    <tr key={`${part.type}-${part.name}-${index}`} className="border-t align-top">
                      <td className="px-2.5 py-1.5 font-mono break-all">{part.name}</td>
                      <td className="px-2.5 py-1.5 whitespace-nowrap">
                        {t(
                          part.type === "file"
                            ? "admin.channels.previewPanel.multipartFileType"
                            : "admin.channels.previewPanel.multipartTextType",
                        )}
                      </td>
                      <td className="px-2.5 py-1.5 font-mono break-all">
                        {part.type === "file" && meta
                          ? t("admin.channels.previewPanel.multipartFileValue", {
                              filename: meta.filename,
                              contentType: meta.contentType,
                              sizeLabel: meta.sizeLabel,
                              source: `${part.source}[${part.index}]`,
                            })
                          : part.type === "text"
                            ? part.value
                            : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="text-[11px] font-medium text-muted-foreground">
            {t("admin.channels.previewPanel.multipartSampleStructure")}
          </div>
          <pre className="scrollbar-ui max-h-[260px] overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-[11px] leading-relaxed whitespace-pre">
            {preview.parts
              .map((part) => {
                const block =
                  part.type === "file"
                    ? [
                        `Content-Disposition: form-data; name="${part.name}"; filename="${multipartSampleFileMeta(part.source).filename}"`,
                        `Content-Type: ${multipartSampleFileMeta(part.source).contentType}`,
                        "",
                        t("admin.channels.previewPanel.multipartBinaryPlaceholder", {
                          filename: multipartSampleFileMeta(part.source).filename,
                          contentType: multipartSampleFileMeta(part.source).contentType,
                          source: `${part.source}[${part.index}]`,
                        }),
                      ].join("\r\n")
                    : [
                        `Content-Disposition: form-data; name="${part.name}"`,
                        "",
                        part.type === "text" ? part.value : "",
                      ].join("\r\n");
                return `--${sampleBoundary}\r\n${block}\r\n`;
              })
              .join("") +
              `--${sampleBoundary}--\r\n`}
          </pre>
        </div>
      ) : (
        <pre className="scrollbar-ui max-h-[320px] overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-[11px] leading-relaxed whitespace-pre">
          {JSON.stringify(preview.body, null, 2)}
        </pre>
      )}
    </div>
  );
}
