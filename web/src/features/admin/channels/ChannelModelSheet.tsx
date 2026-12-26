"use client";

import {
  buildExecutionTemplate,
  CANONICAL_FIELDS,
  channelById,
  channelModelById,
  type ChannelsSnapshot,
  cloneData,
  defaultVideoModes,
  draftVideoModes,
  type ExecutionMapping,
  isChannelCapability,
  normalizeProtocolId,
  normalizeVideoModes,
  protocolById,
  referenceEndpointKey,
  type ReferenceMappingChange,
  referenceMappingConflictSources,
  type RequestBodyFormat,
  schemaFieldByKey,
  validateChannelModelFields,
  type ValidationIssue,
  VIDEO_MODES,
  type VideoModeBranch,
  videoModeByKey,
} from "@leosa/shared/channels";
import type { TFunction } from "i18next";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAppFeedback } from "@/components/ui/use-app-feedback";

import { adminApi, adminErrorMessage } from "../api";
import { useAdminFieldFocus } from "../hooks/use-admin-field-focus";
import {
  CHANNEL_BASIC_FIELD_IDS,
  type ChannelAdvancedFieldError,
  ChannelBasicTab,
  type ChannelModelBasicField,
} from "./ChannelBasicTab";
import { ChannelMappingEditor, type ChannelMappingFieldError } from "./ChannelMappingEditor";
import { ChannelRequestPreview } from "./ChannelRequestPreview";
import {
  bindingModelsOf,
  buildChannelModelWriteInput,
  type ChannelModelDraft,
  channelModelDraftOf,
  convertDraftReferenceMappingsForFormat,
  draftReferenceFormat,
  mappingFormatConflict,
  missingReferenceTargetSources,
  parseConstantsText,
  reconcileReferenceVideoModes,
  referenceMappingsSnapshot,
  refreshAfterWriteConflict,
  replaceSchemaForCapability,
  setDraftEndpointFormat,
  withReferenceMappings,
} from "./channels-drafts";
import {
  canonicalFieldLabel,
  protocolLabelOf,
  validationMessage,
  videoModeLabelOf,
} from "./channels-meta";
import {
  ChannelSchemaEditor,
  type ChannelSchemaFieldError,
  type ChannelVideoModesError,
  type DraftUpdater,
  type LocalSchemaError,
} from "./ChannelSchemaEditor";
import { CapabilityBadge, EntityStatusBadge, ProtocolBadge, SheetErrorSlot } from "./ChannelsUi";

export interface ChannelModelSheetProps {
  open: boolean;
  channelModelId: string;
  snapshot: ChannelsSnapshot;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

type SheetTab = "basic" | "capability" | "mapping" | "preview";

interface MappingStructureSource {
  kind?: string;
  target?: string;
  pair?: string[];
  singleTarget?: string;
}

function describeReferenceMappingTarget(t: TFunction, mapping: MappingStructureSource): string {
  const kind = mapping.kind || "array";
  if (kind === "pair" || kind === "file-pair") {
    const pair = Array.isArray(mapping.pair) ? mapping.pair : [];
    const first = (pair[0] ?? "").trim() || "—";
    const second = (pair[1] ?? "").trim() || "—";
    return `${kind} → ${first} / ${second}`;
  }
  const target = (mapping.target ?? "").trim() || "—";
  const single = (mapping.singleTarget ?? "").trim();
  if (kind !== "file[]" || !single) return `${kind} → ${target}`;
  return `${kind} → ${target}${String(t("admin.channels.mapping.formatConversionSingleTarget", { field: single }))}`;
}

function formatReferenceMappingStructure(t: TFunction, mapping: ExecutionMapping): string {
  if (
    mapping.kind === "byVideoMode"
    && mapping.byVideoMode
    && typeof mapping.byVideoMode === "object"
    && !Array.isArray(mapping.byVideoMode)
  ) {
    const branches = Object.entries(mapping.byVideoMode as Record<string, VideoModeBranch>).map(
      ([modeKey, branch]) =>
        String(
          t("admin.channels.mapping.formatConversionBranch", {
            mode: videoModeLabelOf(t, modeKey),
            structure: describeReferenceMappingTarget(t, branch ?? {}),
          }),
        ),
    );
    return branches.length
      ? `byVideoMode [${branches.join(String(t("admin.channels.mapping.formatConversionBranchSeparator")))}]`
      : "byVideoMode";
  }
  return describeReferenceMappingTarget(t, mapping);
}

function withCompatibleReferenceSnapshot(
  snapshots: Partial<Record<RequestBodyFormat, ExecutionMapping[]>>,
  format: RequestBodyFormat,
  references: ExecutionMapping[],
): Partial<Record<RequestBodyFormat, ExecutionMapping[]>> {
  if (referenceMappingConflictSources(references, format).length) return snapshots;
  return { ...snapshots, [format]: references };
}

interface PendingFormatConversion {
  endpointKey: string;
  fromFormat: RequestBodyFormat;
  toFormat: RequestBodyFormat;
  changes: ReferenceMappingChange[];
}

type ModelSaveError =
  | { scope: "basic"; field: ChannelModelBasicField; message: string }
  | { scope: "schema"; fieldKey: string | null; message: string }
  | { scope: "videoModes"; modeKey: string | null; message: string }
  | { scope: "mapping"; source: string | null; message: string }
  | { scope: "advanced"; kind: "constants" | "endpoint" | "endpoints"; endpointKey?: string; message: string }
  | { scope: "refDelivery"; message: string };

/** 渠道模型抽屉：固定头部 / 页签切换「基本」「前台能力」「参数映射」「请求预览」/ 固定底部保存栏。 */
export function ChannelModelSheet({
  open,
  channelModelId,
  snapshot,
  onClose,
  onSaved,
}: ChannelModelSheetProps) {
  const { t } = useTranslation();
  const { message } = useAppFeedback();
  const focusField = useAdminFieldFocus();
  const [draft, setDraft] = useState<ChannelModelDraft | null>(() => {
    const record = channelModelById(snapshot, channelModelId);
    return record ? channelModelDraftOf(record) : null;
  });
  const [activeTab, setActiveTab] = useState<SheetTab>("basic");
  const [openFields, setOpenFields] = useState<Set<string>>(() => new Set());
  const [localSchemaError, setLocalSchemaError] = useState<LocalSchemaError | null>(null);
  const [jsonOpen, setJsonOpen] = useState(false);
  const [copyFromId, setCopyFromId] = useState("");
  const [previewVideoMode, setPreviewVideoMode] = useState("");
  const [fieldError, setFieldError] = useState<ModelSaveError | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [pendingConversion, setPendingConversion] = useState<PendingFormatConversion | null>(null);
  const referenceSnapshotsRef = useRef<Partial<Record<RequestBodyFormat, ExecutionMapping[]>>>({});
  const referenceSnapshotEndpointRef = useRef<string | null>(null);

  if (!draft) return null;

  const localCustomFields = Array.isArray(draft.paramSchema.customFields) ? draft.paramSchema.customFields : [];
  const localCustomKeys = new Set(localCustomFields.map((field) => field.key));

  const updateDraft: DraftUpdater = (updater) => {
    setDraft((prev) => (prev ? updater(prev) : prev));
    setActionError(null);
  };

  const updateSchemaDraft: DraftUpdater = (updater) => {
    setDraft((prev) => (prev ? updater(prev) : prev));
    setActionError(null);
    setFieldError((prev) =>
      prev && (prev.scope === "schema" || prev.scope === "videoModes") ? null : prev,
    );
  };

  const updateMappingDraft: DraftUpdater = (updater) => {
    setDraft((prev) => (prev ? updater(prev) : prev));
    setActionError(null);
    setFieldError((prev) =>
      prev && (prev.scope === "mapping" || prev.scope === "advanced" || prev.scope === "refDelivery")
        ? null
        : prev,
    );
  };

  const updateAdvancedDraft: DraftUpdater = (updater) => {
    setDraft((prev) => (prev ? updater(prev) : prev));
    setActionError(null);
    setFieldError((prev) => (prev?.scope === "advanced" ? null : prev));
  };

  const updateRefDeliveryDraft: DraftUpdater = (updater) => {
    setDraft((prev) => (prev ? updater(prev) : prev));
    setActionError(null);
    setFieldError((prev) => (prev?.scope === "refDelivery" ? null : prev));
  };

  const failField = (error: ModelSaveError) => {
    setActionError(null);
    setFieldError(error);
    let targetId: string;
    switch (error.scope) {
      case "basic":
        setActiveTab("basic");
        targetId = CHANNEL_BASIC_FIELD_IDS[error.field];
        break;
      case "schema": {
        setActiveTab("capability");
        const fieldKey = error.fieldKey;
        const hasField = Boolean(
          fieldKey && (schemaFieldByKey(draft.paramSchema, fieldKey) || localCustomKeys.has(fieldKey)),
        );
        if (fieldKey && hasField) {
          setOpenFields((prev) => {
            if (prev.has(fieldKey)) return prev;
            const next = new Set(prev);
            next.add(fieldKey);
            return next;
          });
          targetId = `cm-schema-field-${fieldKey}`;
        } else {
          targetId = "cm-schema-preset";
        }
        break;
      }
      case "videoModes": {
        setActiveTab("capability");
        const mode = error.modeKey ? videoModeByKey(error.modeKey) : null;
        const supported =
          draft.capability === "video" && error.modeKey
            ? (draftVideoModes(draft)?.supported ?? []).includes(error.modeKey)
            : false;
        targetId =
          error.modeKey && supported && mode?.imageLimit.kind === "configurable"
            ? `cm-video-mode-${error.modeKey}-max`
            : "cm-video-modes";
        break;
      }
      case "mapping": {
        setActiveTab("mapping");
        const source = error.source;
        const hasRow =
          source !== null &&
          (CANONICAL_FIELDS[draft.capability] ?? []).some((field) => field.key === source);
        targetId = hasRow ? `cm-mapping-row-${source}` : "cm-mapping-section";
        break;
      }
      case "advanced": {
        setActiveTab("basic");
        if (error.kind === "constants") {
          targetId = "cm-constants";
        } else if (error.kind === "endpoint" && error.endpointKey) {
          targetId = `cm-endpoint-${error.endpointKey}`;
        } else {
          targetId = "cm-endpoints";
        }
        break;
      }
      case "refDelivery":
        setActiveTab("basic");
        targetId = "cm-ref-delivery-section";
        break;
    }
    focusField(targetId);
  };

  const errorOfIssue = (issue: ValidationIssue): ModelSaveError => {
    const message = validationMessage(t, issue);
    const code = issue.code;
    if (code.startsWith("channel_model.")) {
      if (code === "channel_model.capability_invalid") {
        return { scope: "basic", field: "capability", message };
      }
      if (code === "channel_model.protocol_invalid") {
        return { scope: "basic", field: "protocol", message };
      }
      return { scope: "basic", field: "key", message };
    }
    if (code.startsWith("param.")) {
      const keyParam = issue.params?.key;
      if (
        typeof keyParam === "string" &&
        (schemaFieldByKey(draft.paramSchema, keyParam) || localCustomKeys.has(keyParam))
      ) {
        return { scope: "schema", fieldKey: keyParam, message };
      }
      const labelParam = issue.params?.field;
      if (typeof labelParam === "string") {
        const custom = localCustomFields.find(
          (field) =>
            field.key === labelParam ||
            field.labelZh === labelParam ||
            field.labelEn === labelParam,
        );
        if (custom) return { scope: "schema", fieldKey: custom.key, message };
        const fromSchema = draft.paramSchema?.fields?.find(
          (field) => field.label === labelParam || field.key === labelParam,
        )?.key;
        if (fromSchema && schemaFieldByKey(draft.paramSchema, fromSchema)) {
          return { scope: "schema", fieldKey: fromSchema, message };
        }
        const canonical = (CANONICAL_FIELDS[draft.capability] ?? []).find(
          (field) =>
            field.label === labelParam ||
            field.key === labelParam ||
            canonicalFieldLabel(t, draft.capability, field.key) === labelParam,
        );
        if (canonical && schemaFieldByKey(draft.paramSchema, canonical.key)) {
          return { scope: "schema", fieldKey: canonical.key, message };
        }
      }
      return { scope: "schema", fieldKey: null, message };
    }
    if (code.startsWith("custom_param.")) {
      const keyParam = issue.params?.key;
      if (typeof keyParam === "string" && localCustomKeys.has(keyParam)) {
        return { scope: "schema", fieldKey: keyParam, message };
      }
      return { scope: "schema", fieldKey: null, message };
    }
    if (code.startsWith("video.")) {
      if (draft.capability !== "video") {
        return { scope: "schema", fieldKey: null, message };
      }
      if (code === "video.limit_invalid") {
        const modeParam = issue.params?.mode;
        const mode = VIDEO_MODES.find(
          (item) =>
            item.label === modeParam ||
            item.key === modeParam ||
            videoModeLabelOf(t, item.key) === modeParam,
        );
        if (mode) return { scope: "videoModes", modeKey: mode.key, message };
      }
      return { scope: "videoModes", modeKey: null, message };
    }
    if (code === "exec.constants_invalid") {
      return { scope: "advanced", kind: "constants", message };
    }
    if (code === "exec.endpoints_invalid") {
      return { scope: "advanced", kind: "endpoints", message };
    }
    if (code === "exec.endpoint_key_invalid" || code === "exec.endpoint_value_invalid") {
      const endpointKey = issue.params?.key;
      const exists =
        typeof endpointKey === "string" &&
        (protocolById(draft.protocol)?.endpoints ?? []).some((endpoint) => endpoint.key === endpointKey);
      return exists
        ? { scope: "advanced", kind: "endpoint", endpointKey: String(endpointKey), message }
        : { scope: "advanced", kind: "endpoints", message };
    }
    if (code === "exec.ref_delivery_invalid") {
      return { scope: "refDelivery", message };
    }
    if (code === "exec.request_formats_invalid") {
      return { scope: "advanced", kind: "endpoints", message };
    }
    if (code === "exec.size_table_empty" || code === "exec.size_cell_invalid") {
      const hasRatio = (CANONICAL_FIELDS[draft.capability] ?? []).some((field) => field.key === "ratio");
      return { scope: "mapping", source: hasRatio ? "ratio" : null, message };
    }
    if (code.startsWith("exec.")) {
      const source = issue.params?.source;
      const hasRow =
        typeof source === "string" &&
        (CANONICAL_FIELDS[draft.capability] ?? []).some((field) => field.key === source);
      return { scope: "mapping", source: hasRow ? String(source) : null, message };
    }
    return { scope: "mapping", source: null, message };
  };

  const channel = channelById(snapshot, draft.channelId);

  const basicError = (field: ChannelModelBasicField) =>
    fieldError?.scope === "basic" && fieldError.field === field ? fieldError.message : null;
  const schemaFieldError: ChannelSchemaFieldError | null =
    fieldError?.scope === "schema"
      ? { fieldKey: fieldError.fieldKey, message: fieldError.message }
      : null;
  const videoModesError: ChannelVideoModesError | null =
    fieldError?.scope === "videoModes"
      ? { modeKey: fieldError.modeKey, message: fieldError.message }
      : null;
  const mappingError: ChannelMappingFieldError | null =
    fieldError?.scope === "mapping"
      ? { source: fieldError.source, message: fieldError.message }
      : null;
  const advancedError: ChannelAdvancedFieldError | null =
    fieldError?.scope === "advanced"
      ? {
          kind: fieldError.kind,
          ...(fieldError.endpointKey !== undefined ? { endpointKey: fieldError.endpointKey } : {}),
          message: fieldError.message,
        }
      : null;
  const refDeliveryError = fieldError?.scope === "refDelivery" ? fieldError.message : null;

  const resetReferenceDraftState = () => {
    referenceSnapshotsRef.current = {};
    referenceSnapshotEndpointRef.current = null;
    setPendingConversion(null);
  };

  const referenceSnapshotsFor = (referenceKey: string) => {
    if (referenceSnapshotEndpointRef.current !== referenceKey) {
      referenceSnapshotEndpointRef.current = referenceKey;
      referenceSnapshotsRef.current = {};
    }
    return referenceSnapshotsRef.current;
  };

  const failMissingReferenceTargets = (targetDraft: ChannelModelDraft) => {
    const videoModes = targetDraft.capability === "video" ? (draftVideoModes(targetDraft)?.supported ?? null) : null;
    const missing = missingReferenceTargetSources(targetDraft.executionConfig.mappings, videoModes);
    if (!missing.length) return;
    failField({
      scope: "mapping",
      source: missing[0]!,
      message: String(t("admin.channels.mapping.referenceTargetRequired")),
    });
  };

  const changeCapability = (value: string) => {
    if (!isChannelCapability(value)) return;
    resetReferenceDraftState();
    setFieldError((prev) => (prev?.scope === "basic" && prev.field === "key" ? prev : null));
    setOpenFields(new Set());
    setLocalSchemaError(null);
    setCopyFromId("");
    setPreviewVideoMode("");
    updateDraft((prev) => {
      if (prev.capability === value) return prev;
      const next = cloneData(prev);
      next.capability = value;
      next.protocol = normalizeProtocolId(next.protocol, value);
      next.executionConfig = buildExecutionTemplate(next.protocol, value, next.upstreamModelKey);
      next.constantsText = JSON.stringify(next.executionConfig.constants ?? {}, null, 2);
      next.paramSchema = replaceSchemaForCapability(
        prev.paramSchema,
        prev.capability,
        value,
        next.upstreamModelKey,
      );
      next.videoModes = value === "video" ? normalizeVideoModes(defaultVideoModes()) : null;
      return next;
    });
  };

  const changeProtocol = (value: string) => {
    const protocolId = normalizeProtocolId(value, draft.capability);
    if (protocolId === draft.protocol) return;
    resetReferenceDraftState();
    const found = protocolById(protocolId);
    message.success(
      String(
        t("admin.channels.messages.protocolSwitched", {
          protocol: found ? protocolLabelOf(t, found) : protocolId,
        }),
      ),
    );
    setFieldError((prev) => (prev?.scope === "basic" && prev.field === "key" ? prev : null));
    setCopyFromId("");
    updateDraft((prev) => {
      const next = cloneData(prev);
      next.protocol = protocolId;
      next.executionConfig = buildExecutionTemplate(protocolId, next.capability, next.upstreamModelKey);
      next.constantsText = JSON.stringify(next.executionConfig.constants ?? {}, null, 2);
      return next;
    });
  };

  const handleEndpointFormatChange = (endpointKey: string, nextFormat: RequestBodyFormat) => {
    const protocol = protocolById(draft.protocol);
    const endpoint = protocol?.endpoints.find((item) => item.key === endpointKey);
    if (!endpoint?.allowMultipart) return;
    const referenceKey = referenceEndpointKey(draft.capability, draft.executionConfig);
    if (endpointKey !== referenceKey) {
      updateAdvancedDraft((prev) => setDraftEndpointFormat(prev, endpointKey, nextFormat));
      return;
    }
    const fromFormat = draftReferenceFormat(draft);
    if (fromFormat === nextFormat) return;
    const snapshots = referenceSnapshotsFor(referenceKey);
    const currentReferences = referenceMappingsSnapshot(draft);
    const restored = snapshots[nextFormat];
    if (restored && referenceMappingConflictSources(restored, nextFormat).length === 0) {
      referenceSnapshotsRef.current = withCompatibleReferenceSnapshot(snapshots, fromFormat, currentReferences);
      const reconciled = reconcileReferenceVideoModes(draft, restored, nextFormat);
      const next = withReferenceMappings(setDraftEndpointFormat(draft, endpointKey, nextFormat), reconciled);
      setDraft(next);
      setActionError(null);
      setFieldError((prev) => (prev?.scope === "mapping" || prev?.scope === "advanced" ? null : prev));
      failMissingReferenceTargets(next);
      return;
    }
    if (referenceMappingConflictSources(draft.executionConfig.mappings, nextFormat).length === 0) {
      referenceSnapshotsRef.current = withCompatibleReferenceSnapshot(snapshots, fromFormat, currentReferences);
      updateDraft((prev) => setDraftEndpointFormat(prev, endpointKey, nextFormat));
      setFieldError((prev) => (prev?.scope === "mapping" || prev?.scope === "advanced" ? null : prev));
      return;
    }
    const conversion = convertDraftReferenceMappingsForFormat(draft, nextFormat);
    setPendingConversion({
      endpointKey,
      fromFormat,
      toFormat: nextFormat,
      changes: conversion.changes,
    });
  };

  const confirmFormatConversion = () => {
    const pending = pendingConversion;
    if (!pending) return;
    const converted = convertDraftReferenceMappingsForFormat(draft, pending.toFormat);
    const next = setDraftEndpointFormat(converted.draft, pending.endpointKey, pending.toFormat);
    const referenceKey = referenceEndpointKey(next.capability, next.executionConfig);
    const snapshots = referenceSnapshotsFor(referenceKey);
    const currentReferences = referenceMappingsSnapshot(draft);
    referenceSnapshotsRef.current = withCompatibleReferenceSnapshot(snapshots, pending.fromFormat, currentReferences);
    setDraft(next);
    setActionError(null);
    setPendingConversion(null);
    setFieldError((prev) => (prev?.scope === "mapping" || prev?.scope === "advanced" ? null : prev));
    failMissingReferenceTargets(next);
  };

  const handleSave = async () => {
    if (saving) return;
    const current = draft;
    const conflict = mappingFormatConflict(current);
    if (conflict.sources.length) {
      failField({
        scope: "mapping",
        source: conflict.sources[0]!,
        message: String(
          t(
            conflict.referenceFormat === "json"
              ? "admin.channels.mapping.jsonFileMappingConflict"
              : "admin.channels.mapping.multipartTextMappingConflict",
            {
              sources: conflict.sources
                .map((source) => canonicalFieldLabel(t, current.capability, source))
                .join("、"),
            },
          ),
        ),
      });
      return;
    }
    const key = current.upstreamModelKey.trim();
    if (!key) {
      failField({
        scope: "basic",
        field: "key",
        message: String(t("admin.channels.channelModelSheet.keyRequired")),
      });
      return;
    }
    if (
      snapshot.channelModels.some(
        (cm) => cm.id !== current.id && cm.channelId === current.channelId && cm.upstreamModelKey === key,
      )
    ) {
      failField({
        scope: "basic",
        field: "key",
        message: String(t("admin.channels.channelModelSheet.keyDuplicate", { key })),
      });
      return;
    }
    const bindings = bindingModelsOf(snapshot, current.id);
    const incompatible = bindings.filter((model) => model.capability !== current.capability);
    if (incompatible.length) {
      failField({
        scope: "basic",
        field: "capability",
        message: String(
          t("admin.channels.channelModelSheet.capabilityLocked", {
            names: incompatible.map((model) => model.name).join("、"),
          }),
        ),
      });
      return;
    }
    const constants = parseConstantsText(current.constantsText);
    if (!constants) {
      failField({
        scope: "advanced",
        kind: "constants",
        message: String(t("admin.channels.channelModelSheet.constantsInvalid")),
      });
      return;
    }
    const payload = buildChannelModelWriteInput(current, constants);
    const issue = validateChannelModelFields(payload);
    if (issue) {
      failField(errorOfIssue(issue));
      return;
    }
    setSaving(true);
    setActionError(null);
    setFieldError(null);
    try {
      await adminApi.updateChannelModel(current.id, payload);
      await onSaved();
      message.success(String(t("admin.channels.messages.channelModelSaved", { key })));
      onClose();
    } catch (err) {
      setActionError(adminErrorMessage(err));
      await refreshAfterWriteConflict(err, onSaved);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && saving) return;
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent side="right" width="min(980px, 96vw)" className="gap-0 p-0">
        <SheetHeader className="gap-1 border-b px-5 py-4 pr-12">
          <SheetTitle className="text-base">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-mono break-all">
                {draft.upstreamModelKey || String(t("admin.channels.channelModelSheet.untitled"))}
              </span>
              <CapabilityBadge capability={draft.capability} />
              <ProtocolBadge protocol={draft.protocol} />
              <EntityStatusBadge enabled={draft.enabled} />
            </span>
          </SheetTitle>
          <SheetDescription className="text-xs">
            {channel ? channel.name : String(t("admin.channels.common.unknownChannel"))} ·{" "}
            <span className="font-mono">{draft.id}</span> · {t("admin.channels.channelModelSheet.desc")}
          </SheetDescription>
        </SheetHeader>

        <SheetErrorSlot error={actionError} />

        <Tabs
          value={activeTab}
          onValueChange={(value) => setActiveTab(value as SheetTab)}
          className="flex min-h-0 flex-1 flex-col gap-0"
        >
          <div className="shrink-0 border-b px-5 py-2">
            <TabsList
              variant="line"
              aria-label={String(t("admin.channels.channelModelSheet.tabsAria"))}
            >
              <TabsTrigger value="basic">{t("admin.channels.channelModelSheet.tabBasic")}</TabsTrigger>
              <TabsTrigger value="capability">
                {t("admin.channels.channelModelSheet.tabCapability")}
              </TabsTrigger>
              <TabsTrigger value="mapping">{t("admin.channels.channelModelSheet.tabMapping")}</TabsTrigger>
              <TabsTrigger value="preview">{t("admin.channels.channelModelSheet.tabPreview")}</TabsTrigger>
            </TabsList>
          </div>

          <TabsContent
            value="basic"
            className="scrollbar-ui scrollbar-ui-stable min-h-0 flex-1 overflow-y-auto px-5 py-4"
          >
            <ChannelBasicTab
              draft={draft}
              systemRefDelivery={snapshot.systemRefDelivery}
              keyError={basicError("key")}
              capabilityError={basicError("capability")}
              protocolError={basicError("protocol")}
              refDeliveryError={refDeliveryError}
              advancedError={advancedError}
              onKeyChange={(value) => {
                setFieldError((prev) =>
                  prev?.scope === "basic" && prev.field === "key" ? null : prev,
                );
                updateDraft((prev) => ({ ...prev, upstreamModelKey: value }));
              }}
              onCapabilityChange={changeCapability}
              onProtocolChange={changeProtocol}
              onEndpointFormatChange={handleEndpointFormatChange}
              onEnabledChange={(checked) => updateDraft((prev) => ({ ...prev, enabled: checked }))}
              updateRefDeliveryDraft={updateRefDeliveryDraft}
              updateAdvancedDraft={updateAdvancedDraft}
            />
          </TabsContent>

          <TabsContent
            value="capability"
            className="scrollbar-ui scrollbar-ui-stable min-h-0 flex-1 overflow-y-auto px-5 py-4"
          >
            <ChannelSchemaEditor
              draft={draft}
              updateDraft={updateSchemaDraft}
              schemaFieldError={schemaFieldError}
              videoModesError={videoModesError}
              localError={localSchemaError}
              onLocalErrorChange={setLocalSchemaError}
              openFields={openFields}
              onOpenFieldsChange={setOpenFields}
            />
          </TabsContent>

          <TabsContent
            value="mapping"
            className="scrollbar-ui scrollbar-ui-stable min-h-0 flex-1 overflow-y-auto px-5 py-4"
          >
            <ChannelMappingEditor
              draft={draft}
              updateDraft={updateMappingDraft}
              channelModels={snapshot.channelModels}
              channels={snapshot.channels}
              copyFromId={copyFromId}
              onCopyFromIdChange={setCopyFromId}
              mappingError={mappingError}
              onConfigCopied={resetReferenceDraftState}
              onMessage={(kind, text) => {
                if (kind === "success") message.success(text);
                else message.info(text);
              }}
            />
          </TabsContent>

          <TabsContent
            value="preview"
            className="scrollbar-ui scrollbar-ui-stable min-h-0 flex-1 overflow-y-auto px-5 py-4"
          >
            <ChannelRequestPreview
              draft={draft}
              channelBaseUrl={channel?.baseUrl ?? ""}
              systemRefDelivery={snapshot.systemRefDelivery}
              previewVideoMode={previewVideoMode}
              onPreviewVideoModeChange={setPreviewVideoMode}
              jsonOpen={jsonOpen}
              onJsonOpenChange={setJsonOpen}
            />
          </TabsContent>
        </Tabs>

        <SheetFooter className="mt-0 flex-row items-center justify-end gap-2 border-t px-5 py-3">
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="button" loading={saving} disabled={saving} onClick={() => void handleSave()}>
            {t("admin.channels.channelModelSheet.save")}
          </Button>
        </SheetFooter>

        <Dialog
          open={pendingConversion !== null}
          onOpenChange={(open) => {
            if (!open) setPendingConversion(null);
          }}
        >
          <DialogContent className="gap-4 sm:max-w-[640px]">
            <DialogHeader className="gap-1">
              <DialogTitle className="text-base">
                {t("admin.channels.mapping.formatConversionTitle")}
              </DialogTitle>
              <DialogDescription className="text-xs leading-relaxed">
                {pendingConversion
                  ? t("admin.channels.mapping.formatConversionDescription", {
                      from: String(
                        t(
                          pendingConversion.fromFormat === "multipart"
                            ? "admin.channels.mapping.advanced.requestFormatMultipart"
                            : "admin.channels.mapping.advanced.requestFormatJson",
                        ),
                      ),
                      to: String(
                        t(
                          pendingConversion.toFormat === "multipart"
                            ? "admin.channels.mapping.advanced.requestFormatMultipart"
                            : "admin.channels.mapping.advanced.requestFormatJson",
                        ),
                      ),
                    })
                  : null}
              </DialogDescription>
            </DialogHeader>
            {pendingConversion ? (
              <div className="rounded-md border bg-muted/30 px-3 py-2.5 text-xs">
                <ul className="space-y-2">
                  {pendingConversion.changes.map((change) => (
                    <li key={change.source} className="break-words">
                      <span className="font-medium">
                        {canonicalFieldLabel(t, draft.capability, change.source)}
                      </span>
                      {String(t("admin.channels.mapping.formatConversionLabelSeparator"))}
                      <code className="rounded bg-background px-1 py-0.5 font-mono text-[11px]">
                        {formatReferenceMappingStructure(t, change.before)}
                      </code>
                      {" → "}
                      <code className="rounded bg-background px-1 py-0.5 font-mono text-[11px]">
                        {formatReferenceMappingStructure(t, change.after)}
                      </code>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => setPendingConversion(null)}>
                {t("common.cancel")}
              </Button>
              <Button type="button" onClick={confirmFormatConversion}>
                {t("admin.channels.mapping.formatConversionConfirm")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </SheetContent>
    </Sheet>
  );
}
