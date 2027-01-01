"use client";

import {
  buildChannelModelPreview,
  draftVideoModes,
  materializeParamSchema,
  type RefDeliveryKind,
  resolvePreviewVideoMode,
} from "@leosa/shared/channels";
import { useTranslation } from "react-i18next";

import { CaretDownOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { ChannelModelPreviewPanel } from "./ChannelModelPreviewPanel";
import type { ChannelModelDraft } from "./channels-drafts";
import { videoModeIsPlanned, videoModeLabelOf } from "./channels-meta";

interface ChannelRequestPreviewProps {
  draft: ChannelModelDraft;
  channelBaseUrl: string;
  systemRefDelivery: RefDeliveryKind;
  previewVideoMode: string;
  onPreviewVideoModeChange: (mode: string) => void;
  jsonOpen: boolean;
  onJsonOpenChange: (open: boolean) => void;
}

/** 渠道模型抽屉「请求预览」页签：只读样例请求与物化后的 JSON schema。 */
export function ChannelRequestPreview({
  draft,
  channelBaseUrl,
  systemRefDelivery,
  previewVideoMode,
  onPreviewVideoModeChange,
  jsonOpen,
  onJsonOpenChange,
}: ChannelRequestPreviewProps) {
  const { t } = useTranslation();
  const effectiveSchema = materializeParamSchema(draft.capability, draft.paramSchema);
  const draftVm = draft.capability === "video" ? draftVideoModes(draft) : null;
  const previewMode = draftVm ? resolvePreviewVideoMode(draftVm, previewVideoMode) : "";
  const preview = buildChannelModelPreview({
    channelId: draft.channelId,
    baseUrl: channelBaseUrl,
    upstreamModelKey: draft.upstreamModelKey,
    capability: draft.capability,
    protocol: draft.protocol,
    paramSchema: effectiveSchema,
    videoModes: draft.videoModes,
    textCapabilities: draft.textCapabilities,
    executionConfig: draft.executionConfig,
    constantsText: draft.constantsText,
    previewVideoMode: previewMode,
    systemRefDelivery,
  });

  return (
    <div className="space-y-4">
      <Card className="gap-4 py-4">
        <CardHeader className="gap-1 px-4">
          <CardTitle className="text-sm">{t("admin.channels.mapping.preview.title")}</CardTitle>
          <CardDescription className="text-xs leading-relaxed">
            {t("admin.channels.mapping.preview.hint")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 px-4">
          {previewMode && draftVm ? (
            <Field className="max-w-[240px] gap-1.5">
              <FieldLabel htmlFor="cm-preview-mode" className="text-xs font-medium">
                {t("admin.channels.mapping.preview.videoModeLabel")}
              </FieldLabel>
              <Select value={previewMode} onValueChange={onPreviewVideoModeChange}>
                <SelectTrigger
                  id="cm-preview-mode"
                  size="sm"
                  className="w-full text-xs"
                  aria-label={String(t("admin.channels.mapping.preview.videoModeLabel"))}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {draftVm.supported.map((key) => (
                    <SelectItem key={key} value={key}>
                      {videoModeLabelOf(t, key)}
                      {videoModeIsPlanned(key)
                        ? String(t("admin.channels.mapping.preview.plannedSuffix"))
                        : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          ) : null}
          <ChannelModelPreviewPanel preview={preview} />
        </CardContent>
      </Card>

      <Card className="gap-0 overflow-hidden py-0">
        <Collapsible open={jsonOpen} onOpenChange={onJsonOpenChange}>
          <CollapsibleTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              className="h-auto w-full justify-between gap-2 rounded-none px-4 py-3.5 text-left text-sm font-semibold hover:bg-muted/40"
            >
              {t("admin.channels.channelModelSheet.jsonTitle")}
              <CaretDownOutlined
                className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${jsonOpen ? "rotate-180" : ""}`}
              />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <pre className="scrollbar-ui max-h-[320px] overflow-auto border-t bg-muted/40 p-3 font-mono text-[11px] leading-relaxed">
              {JSON.stringify(effectiveSchema, null, 2)}
            </pre>
          </CollapsibleContent>
        </Collapsible>
      </Card>
    </div>
  );
}
