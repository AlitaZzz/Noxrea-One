"use client";

import {
  INSPIRATION_DEFAULT_INTERVAL_MINUTES,
  INSPIRATION_INTERVAL_MINUTES,
  INSPIRATION_MODES,
  INSPIRATION_README_URLS_MAX_COUNT,
  INSPIRATION_SOURCE_KINDS,
  INSPIRATION_SYNC_MAX_ENTRIES,
  type InspirationIntervalMinutes,
  type InspirationMode,
  type InspirationSourceKind,
  type InspirationSourceRecord,
  type InspirationTestFetchResult,
  validateInspirationSourceInput,
} from "@leosa/shared/inspirations";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { cn } from "@/lib/utils";

import { adminApi, adminErrorMessage } from "../api";
import { DrawerSection, FieldLabel, FormHint, SheetErrorSlot } from "../channels/ChannelsUi";
import { AdminAlert } from "../components/AdminAlert";
import { AdminFieldError } from "../components/AdminFieldError";
import { formatCount } from "../format";
import { useAdminFieldFocus } from "../hooks/use-admin-field-focus";
import {
  draftToWriteInput,
  inspirationIntervalLabel,
  inspirationKindDescription,
  inspirationKindLabel,
  inspirationModeLabel,
  type InspirationSourceDraft,
  inspirationValidationMessage,
  parseInspirationFieldIssues,
} from "./inspiration-meta";
import { ModeBadge, SourceEnabledBadge } from "./InspirationsUi";

interface InspirationSourceSheetProps {
  mode: "create" | "edit";
  source: InspirationSourceRecord | null;
  onClose: () => void;
  onSaved: (source: InspirationSourceRecord, mode: "create" | "edit") => Promise<void> | void;
}

const FIELD_ELEMENT_IDS: Record<string, string> = {
  name: "inspiration-source-name",
  kind: "inspiration-source-kind",
  "config.casesUrl": "inspiration-source-cases-url",
  "config.taxonomyUrl": "inspiration-source-taxonomy-url",
  "config.feedUrl": "inspiration-source-feed-url",
  "config.pageUrl": "inspiration-source-page-url",
  "config.readmeUrls": "inspiration-source-readme-urls",
  intervalMinutes: "inspiration-source-interval",
  "defaults.mode": "inspiration-source-default-mode",
  "defaults.category": "inspiration-source-default-category",
  "defaults.tags": "inspiration-source-default-tags",
  "defaults.credit": "inspiration-source-default-credit",
  "defaults.license": "inspiration-source-default-license",
};

function draftFromSource(source: InspirationSourceRecord | null): InspirationSourceDraft {
  if (!source) {
    return {
      name: "",
      kind: "seedance_cases",
      casesUrl: "",
      taxonomyUrl: "",
      feedUrl: "",
      pageUrl: "",
      readmeUrlsText: "",
      enabled: true,
      intervalMinutes: INSPIRATION_DEFAULT_INTERVAL_MINUTES,
      defaultMode: "image",
      defaultCategory: "",
      defaultTagsText: "",
      defaultCredit: "",
      defaultLicense: "",
    };
  }
  return {
    name: source.name,
    kind: source.kind,
    casesUrl: source.config.casesUrl ?? "",
    taxonomyUrl: source.config.taxonomyUrl ?? "",
    feedUrl: source.config.feedUrl ?? "",
    pageUrl: source.config.pageUrl ?? "",
    readmeUrlsText: (source.config.readmeUrls ?? []).join("\n"),
    enabled: source.enabled,
    intervalMinutes: source.intervalMinutes,
    defaultMode: source.defaults.mode,
    defaultCategory: source.defaults.category,
    defaultTagsText: source.defaults.tags.join(", "),
    defaultCredit: source.defaults.credit,
    defaultLicense: source.defaults.license,
  };
}

/** 灵感来源新建 / 编辑抽屉：表单校验、只读试抓取与保存。 */
export function InspirationSourceSheet({
  mode,
  source,
  onClose,
  onSaved,
}: InspirationSourceSheetProps) {
  const { t } = useTranslation();
  const { message } = useAppFeedback();
  const focusField = useAdminFieldFocus();
  const resultRef = useRef<HTMLDivElement>(null);

  const [draft, setDraft] = useState<InspirationSourceDraft>(() => draftFromSource(source));
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<InspirationTestFetchResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const editing = mode === "edit" ? source : null;
  const busy = saving || testing;

  const updateDraft = (patch: Partial<InspirationSourceDraft>, fields: string[] = []) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    setSheetError(null);
    setTestError(null);
    setTestResult(null);
    if (fields.length > 0) {
      setFieldErrors((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const field of fields) {
          if (field in next) {
            delete next[field];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
  };

  const fieldError = (field: string): string | null => fieldErrors[field] ?? null;
  const errorProps = (field: string) => {
    const text = fieldError(field);
    return {
      "aria-invalid": text ? true : undefined,
      "aria-describedby": text ? `${FIELD_ELEMENT_IDS[field]}-error` : undefined,
    };
  };

  const validateDraft = (): {
    input: ReturnType<typeof draftToWriteInput> | null;
    errors: Record<string, string>;
  } => {
    const input = draftToWriteInput(draft);
    const issues = validateInspirationSourceInput(input);
    if (issues.length === 0) return { input, errors: {} };
    const errors: Record<string, string> = {};
    for (const issue of issues) {
      if (!(issue.field in errors)) {
        errors[issue.field] = inspirationValidationMessage(t, issue);
      }
    }
    setFieldErrors(errors);
    const firstField = issues[0]?.field ?? null;
    setSheetError(
      String(
        t("admin.inspirations.sheet.fieldErrorSummary", {
          fields: Object.values(errors).join(String(t("admin.channels.common.listSeparator"))),
        }),
      ),
    );
    if (firstField) focusField(FIELD_ELEMENT_IDS[firstField] ?? "");
    return { input: null, errors };
  };

  const applyServerFieldErrors = (error: unknown): boolean => {
    const parsed = parseInspirationFieldIssues(error);
    const fields = Object.keys(parsed);
    if (fields.length === 0) return false;
    const messages: Record<string, string> = {};
    for (const field of fields) {
      messages[field] = inspirationValidationMessage(t, { code: parsed[field].code });
    }
    setFieldErrors(messages);
    setSheetError(
      String(
        t("admin.inspirations.sheet.fieldErrorSummary", {
          fields: Object.values(messages).join(String(t("admin.channels.common.listSeparator"))),
        }),
      ),
    );
    const first = fields[0];
    if (first) focusField(FIELD_ELEMENT_IDS[first] ?? "");
    return true;
  };

  const handleTestFetch = async () => {
    if (busy) return;
    const { input } = validateDraft();
    if (!input) return;
    setTesting(true);
    setTestError(null);
    setTestResult(null);
    try {
      const result = await adminApi.testFetchInspirationSource(input);
      setTestResult(result);
      requestAnimationFrame(() => {
        resultRef.current?.scrollIntoView?.({ block: "nearest" });
      });
    } catch (err) {
      setTestError(adminErrorMessage(err));
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    if (busy) return;
    const { input } = validateDraft();
    if (!input) return;
    setSaving(true);
    setSheetError(null);
    try {
      const saved = editing
        ? await adminApi.updateInspirationSource(editing.id, input)
        : await adminApi.createInspirationSource(input);
      await onSaved(saved, mode);
      message.success(
        String(
          t(
            mode === "create" ? "admin.inspirations.messages.created" : "admin.inspirations.messages.saved",
            { name: saved.name },
          ),
        ),
      );
      onClose();
    } catch (err) {
      if (!applyServerFieldErrors(err)) {
        setSheetError(adminErrorMessage(err));
      }
    } finally {
      setSaving(false);
    }
  };

  const kind = draft.kind;
  const taggedInputError = (field: string) => (
    <AdminFieldError id={`${FIELD_ELEMENT_IDS[field]}-error`} message={fieldError(field)} />
  );

  return (
    <Sheet
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen && busy) return;
        if (!nextOpen) onClose();
      }}
    >
      <SheetContent side="right" width="min(720px, 100vw)" className="gap-0 p-0">
        <SheetHeader className="gap-1 border-b px-5 py-4 pr-12">
          <SheetTitle className="text-base">
            <span className="flex flex-wrap items-center gap-2">
              {editing
                ? editing.name || String(t("admin.inspirations.sheet.untitled"))
                : t("admin.inspirations.sheet.createTitle")}
              {editing ? <SourceEnabledBadge enabled={draft.enabled} /> : null}
            </span>
          </SheetTitle>
          <SheetDescription className="text-xs">
            {editing ? (
              <>
                <span className="font-mono">{editing.id}</span> · {t("admin.inspirations.sheet.editDesc")}
              </>
            ) : (
              t("admin.inspirations.sheet.createDesc")
            )}
          </SheetDescription>
        </SheetHeader>

        <SheetErrorSlot error={sheetError} />

        <div className="scrollbar-ui scrollbar-ui-stable min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <DrawerSection
            label={String(t("admin.inspirations.sheet.basicLabel"))}
            title={String(t("admin.inspirations.sheet.basicTitle"))}
          >
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px]">
              <div className="min-w-0">
                <FieldLabel htmlFor={FIELD_ELEMENT_IDS.name} required>
                  {t("admin.inspirations.sheet.nameLabel")}
                </FieldLabel>
                <Input
                  id={FIELD_ELEMENT_IDS.name}
                  type="text"
                  value={draft.name}
                  placeholder={String(t("admin.inspirations.sheet.namePlaceholder"))}
                  autoComplete="off"
                  {...errorProps("name")}
                  onChange={(event) => updateDraft({ name: event.target.value }, ["name"])}
                />
                {taggedInputError("name")}
              </div>
              <div className="min-w-0">
                <FieldLabel htmlFor={FIELD_ELEMENT_IDS.kind} required>
                  {t("admin.inspirations.sheet.kindLabel")}
                </FieldLabel>
                <Select
                  value={draft.kind}
                  onValueChange={(value) => {
                    if (!(INSPIRATION_SOURCE_KINDS as readonly string[]).includes(value)) return;
                    updateDraft(
                      { kind: value as InspirationSourceKind },
                      [
                        "kind",
                        "config.casesUrl",
                        "config.taxonomyUrl",
                        "config.feedUrl",
                        "config.pageUrl",
                        "config.readmeUrls",
                      ],
                    );
                  }}
                >
                  <SelectTrigger id={FIELD_ELEMENT_IDS.kind} className="w-full" {...errorProps("kind")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {INSPIRATION_SOURCE_KINDS.map((item) => (
                      <SelectItem key={item} value={item}>
                        {inspirationKindLabel(t, item)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {taggedInputError("kind")}
                <FormHint className="mt-1">{inspirationKindDescription(t, draft.kind)}</FormHint>
              </div>
            </div>
          </DrawerSection>

          <DrawerSection
            label={String(t("admin.inspirations.sheet.configLabel"))}
            title={String(t("admin.inspirations.sheet.configTitle"))}
          >
            <div className="grid gap-3">
              {kind === "seedance_cases" ? (
                <>
                  <div className="min-w-0">
                    <FieldLabel htmlFor={FIELD_ELEMENT_IDS["config.casesUrl"]} required>
                      {t("admin.inspirations.sheet.casesUrlLabel")}
                    </FieldLabel>
                    <Input
                      id={FIELD_ELEMENT_IDS["config.casesUrl"]}
                      type="url"
                      className="font-mono text-xs"
                      value={draft.casesUrl}
                      placeholder={String(t("admin.inspirations.sheet.casesUrlPlaceholder"))}
                      autoComplete="off"
                      {...errorProps("config.casesUrl")}
                      onChange={(event) =>
                        updateDraft({ casesUrl: event.target.value }, ["config.casesUrl"])
                      }
                    />
                    {taggedInputError("config.casesUrl")}
                    <FormHint className="mt-1">{t("admin.inspirations.sheet.casesUrlHint")}</FormHint>
                  </div>
                  <div className="min-w-0">
                    <FieldLabel htmlFor={FIELD_ELEMENT_IDS["config.taxonomyUrl"]} required>
                      {t("admin.inspirations.sheet.taxonomyUrlLabel")}
                    </FieldLabel>
                    <Input
                      id={FIELD_ELEMENT_IDS["config.taxonomyUrl"]}
                      type="url"
                      className="font-mono text-xs"
                      value={draft.taxonomyUrl}
                      placeholder={String(t("admin.inspirations.sheet.taxonomyUrlPlaceholder"))}
                      autoComplete="off"
                      {...errorProps("config.taxonomyUrl")}
                      onChange={(event) =>
                        updateDraft({ taxonomyUrl: event.target.value }, ["config.taxonomyUrl"])
                      }
                    />
                    {taggedInputError("config.taxonomyUrl")}
                    <FormHint className="mt-1">{t("admin.inspirations.sheet.taxonomyUrlHint")}</FormHint>
                  </div>
                </>
              ) : kind === "haohaoxue_prompts" ? (
                <div className="min-w-0">
                  <FieldLabel htmlFor={FIELD_ELEMENT_IDS["config.pageUrl"]} required>
                    {t("admin.inspirations.sheet.pageUrlLabel")}
                  </FieldLabel>
                  <Input
                    id={FIELD_ELEMENT_IDS["config.pageUrl"]}
                    type="url"
                    className="font-mono text-xs"
                    value={draft.pageUrl}
                    placeholder={String(t("admin.inspirations.sheet.pageUrlPlaceholder"))}
                    autoComplete="off"
                    {...errorProps("config.pageUrl")}
                    onChange={(event) =>
                      updateDraft({ pageUrl: event.target.value }, ["config.pageUrl"])
                    }
                  />
                  {taggedInputError("config.pageUrl")}
                  <FormHint className="mt-1">{t("admin.inspirations.sheet.pageUrlHint")}</FormHint>
                </div>
              ) : kind === "youmind_readmes" ? (
                <div className="min-w-0">
                  <FieldLabel htmlFor={FIELD_ELEMENT_IDS["config.readmeUrls"]} required>
                    {t("admin.inspirations.sheet.readmeUrlsLabel")}
                  </FieldLabel>
                  <Textarea
                    id={FIELD_ELEMENT_IDS["config.readmeUrls"]}
                    rows={4}
                    className="font-mono text-xs"
                    value={draft.readmeUrlsText}
                    placeholder={String(t("admin.inspirations.sheet.readmeUrlsPlaceholder"))}
                    {...errorProps("config.readmeUrls")}
                    onChange={(event) =>
                      updateDraft({ readmeUrlsText: event.target.value }, ["config.readmeUrls"])
                    }
                  />
                  {taggedInputError("config.readmeUrls")}
                  <FormHint className="mt-1">
                    {t("admin.inspirations.sheet.readmeUrlsHint", { count: INSPIRATION_README_URLS_MAX_COUNT })}
                  </FormHint>
                </div>
              ) : (
                <div className="min-w-0">
                  <FieldLabel htmlFor={FIELD_ELEMENT_IDS["config.feedUrl"]} required>
                    {t("admin.inspirations.sheet.feedUrlLabel")}
                  </FieldLabel>
                  <Input
                    id={FIELD_ELEMENT_IDS["config.feedUrl"]}
                    type="url"
                    className="font-mono text-xs"
                    value={draft.feedUrl}
                    placeholder={String(
                      t(
                        kind === "rss_atom"
                          ? "admin.inspirations.sheet.feedUrlPlaceholderRss"
                          : "admin.inspirations.sheet.feedUrlPlaceholderJson",
                      ),
                    )}
                    autoComplete="off"
                    {...errorProps("config.feedUrl")}
                    onChange={(event) => updateDraft({ feedUrl: event.target.value }, ["config.feedUrl"])}
                  />
                  {taggedInputError("config.feedUrl")}
                  <FormHint className="mt-1">
                    {t(
                      kind === "rss_atom"
                        ? "admin.inspirations.sheet.feedUrlHintRss"
                        : "admin.inspirations.sheet.feedUrlHintJson",
                    )}
                  </FormHint>
                </div>
              )}
              <FormHint>{t("admin.inspirations.sheet.urlHint")}</FormHint>
            </div>
          </DrawerSection>

          <DrawerSection
            label={String(t("admin.inspirations.sheet.scheduleLabel"))}
            title={String(t("admin.inspirations.sheet.scheduleTitle"))}
          >
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px]">
              <div className="min-w-0">
                <FieldLabel htmlFor="inspiration-source-enabled">
                  {t("admin.inspirations.sheet.enabledLabel")}
                </FieldLabel>
                <div className="flex min-h-9 items-center gap-2">
                  <Switch
                    id="inspiration-source-enabled"
                    checked={draft.enabled}
                    aria-label={String(t("admin.inspirations.sheet.enabledLabel"))}
                    onCheckedChange={(checked) => updateDraft({ enabled: checked })}
                  />
                  <span className="text-xs text-muted-foreground">
                    {draft.enabled
                      ? t("admin.inspirations.sheet.enabledOn")
                      : t("admin.inspirations.sheet.enabledOff")}
                  </span>
                </div>
              </div>
              <div className="min-w-0">
                <FieldLabel htmlFor={FIELD_ELEMENT_IDS.intervalMinutes} required>
                  {t("admin.inspirations.sheet.intervalLabel")}
                </FieldLabel>
                <Select
                  value={String(draft.intervalMinutes)}
                  onValueChange={(value) => {
                    const next = Number(value);
                    updateDraft({ intervalMinutes: next as InspirationIntervalMinutes }, [
                      "intervalMinutes",
                    ]);
                  }}
                >
                  <SelectTrigger
                    id={FIELD_ELEMENT_IDS.intervalMinutes}
                    className="w-full"
                    {...errorProps("intervalMinutes")}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {INSPIRATION_INTERVAL_MINUTES.map((minutes) => (
                      <SelectItem key={minutes} value={String(minutes)}>
                        {inspirationIntervalLabel(t, minutes)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {taggedInputError("intervalMinutes")}
                <FormHint className="mt-1">{t("admin.inspirations.sheet.intervalHint")}</FormHint>
              </div>
            </div>
          </DrawerSection>

          <DrawerSection
            label={String(t("admin.inspirations.sheet.defaultsLabel"))}
            title={String(t("admin.inspirations.sheet.defaultsTitle"))}
          >
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <div className="min-w-0">
                <FieldLabel htmlFor={FIELD_ELEMENT_IDS["defaults.mode"]}>
                  {t("admin.inspirations.sheet.defaultModeLabel")}
                </FieldLabel>
                <Select
                  value={draft.defaultMode}
                  onValueChange={(value) => {
                    if (!(INSPIRATION_MODES as readonly string[]).includes(value)) return;
                    updateDraft({ defaultMode: value as InspirationMode }, ["defaults.mode"]);
                  }}
                >
                  <SelectTrigger
                    id={FIELD_ELEMENT_IDS["defaults.mode"]}
                    className="w-full"
                    {...errorProps("defaults.mode")}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {INSPIRATION_MODES.map((item) => (
                      <SelectItem key={item} value={item}>
                        {inspirationModeLabel(t, item)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {taggedInputError("defaults.mode")}
              </div>
              <div className="min-w-0">
                <FieldLabel htmlFor={FIELD_ELEMENT_IDS["defaults.category"]}>
                  {t("admin.inspirations.sheet.defaultCategoryLabel")}
                </FieldLabel>
                <Input
                  id={FIELD_ELEMENT_IDS["defaults.category"]}
                  type="text"
                  value={draft.defaultCategory}
                  placeholder={String(t("admin.inspirations.sheet.defaultCategoryPlaceholder"))}
                  autoComplete="off"
                  {...errorProps("defaults.category")}
                  onChange={(event) =>
                    updateDraft({ defaultCategory: event.target.value }, ["defaults.category"])
                  }
                />
                {taggedInputError("defaults.category")}
              </div>
              <div className="min-w-0 sm:col-span-2">
                <FieldLabel htmlFor={FIELD_ELEMENT_IDS["defaults.tags"]}>
                  {t("admin.inspirations.sheet.defaultTagsLabel")}
                </FieldLabel>
                <Textarea
                  id={FIELD_ELEMENT_IDS["defaults.tags"]}
                  rows={2}
                  value={draft.defaultTagsText}
                  placeholder={String(t("admin.inspirations.sheet.defaultTagsPlaceholder"))}
                  {...errorProps("defaults.tags")}
                  onChange={(event) =>
                    updateDraft({ defaultTagsText: event.target.value }, ["defaults.tags"])
                  }
                />
                {taggedInputError("defaults.tags")}
                <FormHint className="mt-1">
                  {t("admin.inspirations.sheet.defaultTagsHint", {
                    count: 20,
                    length: 32,
                  })}
                </FormHint>
              </div>
              <div className="min-w-0">
                <FieldLabel htmlFor={FIELD_ELEMENT_IDS["defaults.credit"]}>
                  {t("admin.inspirations.sheet.defaultCreditLabel")}
                </FieldLabel>
                <Input
                  id={FIELD_ELEMENT_IDS["defaults.credit"]}
                  type="text"
                  value={draft.defaultCredit}
                  placeholder={String(t("admin.inspirations.sheet.defaultCreditPlaceholder"))}
                  autoComplete="off"
                  {...errorProps("defaults.credit")}
                  onChange={(event) =>
                    updateDraft({ defaultCredit: event.target.value }, ["defaults.credit"])
                  }
                />
                {taggedInputError("defaults.credit")}
              </div>
              <div className="min-w-0">
                <FieldLabel htmlFor={FIELD_ELEMENT_IDS["defaults.license"]}>
                  {t("admin.inspirations.sheet.defaultLicenseLabel")}
                </FieldLabel>
                <Input
                  id={FIELD_ELEMENT_IDS["defaults.license"]}
                  type="text"
                  value={draft.defaultLicense}
                  placeholder={String(t("admin.inspirations.sheet.defaultLicensePlaceholder"))}
                  autoComplete="off"
                  {...errorProps("defaults.license")}
                  onChange={(event) =>
                    updateDraft({ defaultLicense: event.target.value }, ["defaults.license"])
                  }
                />
                {taggedInputError("defaults.license")}
              </div>
            </div>
          </DrawerSection>

          <DrawerSection
            label={String(t("admin.inspirations.sheet.testLabel"))}
            title={String(t("admin.inspirations.sheet.testTitle"))}
            actions={
              <Button
                type="button"
                variant="outline"
                size="sm"
                loading={testing}
                disabled={busy}
                onClick={() => void handleTestFetch()}
              >
                {testing ? t("admin.inspirations.actions.testing") : t("admin.inspirations.actions.testFetch")}
              </Button>
            }
          >
            <FormHint>{t("admin.inspirations.sheet.testDesc")}</FormHint>
            <FormHint className="mt-1">{t("admin.inspirations.sheet.testRateLimitHint")}</FormHint>

            {testError ? (
              <AdminAlert className="mt-3 mb-0">{testError}</AdminAlert>
            ) : null}

            {testResult ? (
              <div ref={resultRef} className="mt-3 space-y-3 rounded-lg border bg-muted/30 p-3">
                <div className="text-xs font-medium">{t("admin.inspirations.sheet.testResultTitle")}</div>
                <div className="text-xs">
                  {t("admin.inspirations.sheet.testSummary", {
                    total: formatCount(testResult.total),
                    accepted: formatCount(testResult.accepted),
                    skipped: formatCount(testResult.skipped),
                  })}
                </div>
                {testResult.truncated ? (
                  <AdminAlert tone="warning" className="mb-0">
                    {t("admin.inspirations.sheet.testTruncated", {
                      max: formatCount(INSPIRATION_SYNC_MAX_ENTRIES),
                    })}
                  </AdminAlert>
                ) : null}

                {testResult.previews.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {t("admin.inspirations.sheet.testNoEntries")}
                  </p>
                ) : (
                  <div>
                    <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">
                      {t("admin.inspirations.sheet.testPreviewsTitle", {
                        count: testResult.previews.length,
                      })}
                    </div>
                    <ul className="space-y-1.5">
                      {testResult.previews.map((preview, index) => (
                        <li
                          key={`${preview.externalId}-${index}`}
                          className="rounded-md border bg-background/70 px-2.5 py-2"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <ModeBadge mode={preview.mode} />
                            <span className="min-w-0 flex-1 truncate text-xs font-medium">
                              {preview.title}
                            </span>
                            <span
                              className={cn(
                                "shrink-0 rounded px-1.5 py-0.5 text-[10px]",
                                preview.hasCover
                                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                  : "bg-muted text-muted-foreground",
                              )}
                            >
                              {preview.hasCover
                                ? t("admin.inspirations.sheet.testHasCover")
                                : t("admin.inspirations.sheet.testNoCover")}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                            <span>{preview.category}</span>
                            {preview.tags.length > 0 ? <span>{preview.tags.join(" · ")}</span> : null}
                            <span className="font-mono break-all">{preview.externalId}</span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {testResult.first ? (
                  <div>
                    <div className="mb-1.5 text-[11px] font-medium text-muted-foreground">
                      {t("admin.inspirations.sheet.testFirstJsonTitle")}
                    </div>
                    <pre className="scrollbar-ui max-h-64 overflow-auto rounded-md border bg-background/70 p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words">
                      {JSON.stringify(testResult.first, null, 2)}
                    </pre>
                  </div>
                ) : null}
              </div>
            ) : null}
          </DrawerSection>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t px-5 py-3">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            {t("admin.inspirations.sheet.cancel")}
          </Button>
          <Button type="button" loading={saving} disabled={busy} onClick={() => void handleSave()}>
            {saving
              ? t("admin.inspirations.sheet.saving")
              : editing
                ? t("admin.inspirations.sheet.save")
                : t("admin.inspirations.sheet.create")}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
