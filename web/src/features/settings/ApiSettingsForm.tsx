/**
 * API 设置抽屉 · 添加 / 编辑供应商表单视图。
 * 占据右栏整体（带返回），不再内联挤压模型列表。
 * 密钥输入不预填掩码（掩码不是密钥）：编辑态留空提交表示保持不变，
 * 眼睛 / 复制按钮按需从后端拉取明文（明文只在内存中展示与复制，不主动回写）。
 */

"use client";

import {
  DEFAULT_PROVIDER_PROTOCOL,
  isProviderProtocol,
  PROVIDER_API_KEY_MAX_LENGTH,
  PROVIDER_BASE_URL_MAX_LENGTH,
  PROVIDER_NAME_MAX_LENGTH,
  PROVIDER_PROTOCOLS,
  type ProviderProtocol,
} from "@leosa/shared/model-config";
import { isHttpUrl } from "@leosa/shared/url";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ArrowLeftOutlined, CopyOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { useProviderApiKey } from "@/features/settings/use-provider-api-key";
import { useModelStore } from "@/lib/model-store";
import type { ModelProvider, ProviderPreset } from "@/lib/types/models";

interface Props {
  mode: "add" | "edit";
  /** 编辑态目标供应商（key 由父组件保证随目标切换而重挂载） */
  provider?: ModelProvider;
  presets: ProviderPreset[];
  /** 保存成功后回调（父组件负责切回详情视图并选中新供应商） */
  onDone: () => void;
  onCancel: () => void;
}

export default function ApiSettingsForm({ mode, provider, presets, onDone, onCancel }: Props) {
  const { t } = useTranslation();
  const { message } = useAppFeedback();
  const addProvider = useModelStore((s) => s.addProvider);
  const updateProvider = useModelStore((s) => s.updateProvider);
  const { loading: fetchingKey, ensurePlain, copyWithFeedback } = useProviderApiKey(mode === "edit" ? provider?.id : undefined);

  const [name, setName] = useState(provider?.name ?? "");
  const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? "");
  const [protocol, setProtocol] = useState<ProviderProtocol>(
    isProviderProtocol(provider?.protocol) ? provider.protocol : DEFAULT_PROVIDER_PROTOCOL,
  );
  const [apiKey, setApiKey] = useState("");
  const [keyDirty, setKeyDirty] = useState(false);
  const [keyVisible, setKeyVisible] = useState(false);
  const [keyLoaded, setKeyLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  // 用户编辑密钥的同步版本与脏标记：异步拉取明文返回时据此判断能否回填输入框，
  // 避免等待期间用户已手动输入的内容被迟到的服务端明文覆盖。
  const keyDirtyRef = useRef(false);
  const keyEditVersionRef = useRef(0);
  const keyVisibleSeqRef = useRef(0);

  const trimmedName = name.trim();
  const trimmedBaseUrl = baseUrl.trim();
  const trimmedApiKey = apiKey.trim();
  const canSave =
    (mode === "add" || provider !== undefined) &&
    trimmedName.length > 0 &&
    trimmedName.length <= PROVIDER_NAME_MAX_LENGTH &&
    trimmedBaseUrl.length > 0 &&
    trimmedBaseUrl.length <= PROVIDER_BASE_URL_MAX_LENGTH &&
    isHttpUrl(trimmedBaseUrl) &&
    trimmedApiKey.length <= PROVIDER_API_KEY_MAX_LENGTH;

  const handleSave = async () => {
    if (!canSave || saving) return;
    setSaving(true);
    try {
      let ok: boolean;
      if (mode === "edit") {
        // 编辑态缺少目标供应商时不得回落到新增分支，直接放弃保存
        if (!provider) return;
        ok = await updateProvider(provider.id, {
          name: trimmedName,
          baseUrl: trimmedBaseUrl,
          protocol,
          // 未改动或留空 → 提交 undefined，保持原密钥
          apiKey: keyDirty ? (trimmedApiKey || undefined) : undefined,
        });
      } else {
        ok = await addProvider(trimmedName, trimmedBaseUrl, trimmedApiKey, protocol);
      }
      // 失败保留表单内容，用户可直接改完重试（失败原因由 store 统一提示）
      if (!ok) return;
      message.success(mode === "edit" ? t("modelConfig.providerUpdated") : t("modelConfig.providerAdded"));
      onDone();
    } catch {
      // 401 等异常由全局流程处理（清 token + 跳登录），这里只兜住 rejection
    } finally {
      setSaving(false);
    }
  };

  // 点击小眼睛：首次揭示时从后端拉取明文密钥
  const handleKeyVisibleChange = async (visible: boolean) => {
    setKeyVisible(visible);
    if (!visible) {
      // 隐藏会作废尚未完成的揭示请求，避免其失败回调把已再次打开的可见态关掉
      keyVisibleSeqRef.current += 1;
      return;
    }
    if (mode !== "edit" || !provider || keyLoaded || keyDirty) return;
    const visibleSeq = ++keyVisibleSeqRef.current;
    const editVersion = keyEditVersionRef.current;
    const plain = await ensurePlain();
    if (plain === null) {
      if (visibleSeq === keyVisibleSeqRef.current) setKeyVisible(false);
      return;
    }
    setKeyLoaded(true);
    // 等待期间用户已手动输入密钥：保留用户输入，不覆盖、也不强行改写可见态
    if (keyDirtyRef.current || keyEditVersionRef.current !== editVersion) return;
    keyEditVersionRef.current += 1;
    setApiKey(plain);
  };

  // 复制按钮：按需拉取明文后复制到剪贴板
  const handleCopyKey = async () => {
    if (mode !== "edit" || !provider) return;
    if (!keyLoaded && !keyDirty) {
      const editVersion = keyEditVersionRef.current;
      const plain = await ensurePlain();
      if (plain === null) return;
      setKeyLoaded(true);
      // 等待期间用户已编辑密钥：不覆盖输入框；仍复制服务端明文（按钮本义）
      if (!keyDirtyRef.current && keyEditVersionRef.current === editVersion) {
        keyEditVersionRef.current += 1;
        setApiKey(plain);
        setKeyVisible(true);
      }
      await copyWithFeedback(plain);
      return;
    }
    await copyWithFeedback(apiKey);
  };

  return (
    <div className="flex-1 min-w-0 flex flex-col">
      {/* 头部：返回 + 标题 */}
      <SheetHeader className="flex-row items-center gap-1 border-b border-border px-4 py-3">
        <Button size="icon-sm" variant="ghost" onClick={onCancel} aria-label={t("modelConfig.back")}>
          <ArrowLeftOutlined />
        </Button>
        <SheetTitle className="text-[15px] font-semibold">
          {mode === "edit" ? t("modelConfig.editProvider") : t("modelConfig.addProvider")}
        </SheetTitle>
      </SheetHeader>

      {/* 字段 */}
      <div className="flex-1 overflow-y-auto px-5 py-4">
        <FieldGroup className="max-w-[560px] gap-4">
          <Field>
            <Label htmlFor="api-settings-name">{t("common.name")}</Label>
            <Input
              id="api-settings-name"
              placeholder={t("modelConfig.myApi")}
              value={name}
              maxLength={PROVIDER_NAME_MAX_LENGTH}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field>
              <Label htmlFor="api-settings-preset">{t("modelConfig.preset")}</Label>
              <Select onValueChange={(presetName) => {
                const p = presets.find((pr) => pr.name === presetName);
                if (!p) return;
                setBaseUrl(p.baseUrl ?? "");
                setProtocol(isProviderProtocol(p.protocol) ? p.protocol : DEFAULT_PROVIDER_PROTOCOL);
              }}>
                <SelectTrigger id="api-settings-preset" className="w-full"><SelectValue placeholder={t("modelConfig.preset")} /></SelectTrigger>
                <SelectContent>
                  {presets.map((preset) => <SelectItem key={preset.name} value={preset.name}>{preset.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <Label htmlFor="api-settings-protocol">{t("modelConfig.protocolLabel")}</Label>
              <Select
                value={protocol}
                onValueChange={(value) => {
                  if (isProviderProtocol(value)) setProtocol(value);
                }}
              >
                <SelectTrigger id="api-settings-protocol" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PROVIDER_PROTOCOLS.map((p) => (
                    <SelectItem key={p} value={p}>{t(`modelConfig.protocol.${p}`)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Field>
            <Label htmlFor="api-settings-base-url">{t("modelConfig.baseUrl")}</Label>
            <Input
              id="api-settings-base-url"
              placeholder="https://api.openai.com/v1"
              value={baseUrl}
              maxLength={PROVIDER_BASE_URL_MAX_LENGTH}
              onChange={(e) => setBaseUrl(e.target.value)}
            />
          </Field>
          <Field>
            <Label htmlFor="api-settings-api-key">{t("modelConfig.apiKey")}</Label>
            <div className="flex gap-1.5">
              <PasswordInput
                id="api-settings-api-key"
                className="flex-1"
                placeholder={mode === "edit" ? t("modelConfig.apiKeyKeepBlank") : "sk-..."}
                value={apiKey}
                maxLength={PROVIDER_API_KEY_MAX_LENGTH}
                onChange={(e) => {
                  keyDirtyRef.current = true;
                  keyEditVersionRef.current += 1;
                  setApiKey(e.target.value);
                  setKeyDirty(true);
                }}
                visible={keyVisible}
                onVisibleChange={handleKeyVisibleChange}
                showLabel={t("auth.login.showPassword")}
                hideLabel={t("auth.login.hidePassword")}
              />
              {mode === "edit" && (
                <Button size="icon-sm" variant="ghost" onClick={handleCopyKey} loading={fetchingKey} aria-label={t("modelConfig.copy")}>
                  <CopyOutlined />
                </Button>
              )}
            </div>
          </Field>
        </FieldGroup>
        <SheetFooter className="mt-6 max-w-[560px] flex-row justify-end border-t border-border p-0 pt-4">
          <Button variant="outline" onClick={onCancel}>{t("common.cancel")}</Button>
          <Button disabled={!canSave} loading={saving} onClick={handleSave}>
            {mode === "edit" ? t("modelConfig.saveChanges") : t("modelConfig.addProvider")}
          </Button>
        </SheetFooter>
      </div>
    </div>
  );
}
