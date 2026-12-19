/**
 * 供应商明文密钥按需拉取与复制反馈。
 * 明文只保存在内存中；同一次挂载内拉取成功后缓存，重复揭示或复制不再请求。
 */

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { useModelStore } from "@/lib/model-store";
import { copyText } from "@/lib/utils/text-export";

interface PendingKeyFetch {
  readonly providerId: string;
  readonly promise: Promise<string | null>;
}

interface KeySnapshot {
  readonly providerId: string | undefined;
  readonly plain: string;
  readonly loading: boolean;
}

export function useProviderApiKey(providerId: string | undefined) {
  const { t } = useTranslation();
  const { message } = useAppFeedback();
  const fetchProviderApiKey = useModelStore((s) => s.fetchProviderApiKey);
  // 明文与加载态随 providerId 存储：切换供应商当帧即丢弃旧状态（含切回旧供应商）
  const [snapshot, setSnapshot] = useState<KeySnapshot>(() => ({
    providerId,
    plain: "",
    loading: false,
  }));
  if (snapshot.providerId !== providerId) {
    setSnapshot({ providerId, plain: "", loading: false });
  }
  // 缓存与在途请求都绑定 providerId：切换供应商时旧明文不得复用或回写
  const cachedRef = useRef<{ providerId: string; key: string } | null>(null);
  const pendingRef = useRef<PendingKeyFetch | null>(null);
  const requestSeqRef = useRef(0);

  // 切换供应商：作废在途请求（旧请求结果与错误按序号丢弃）并解除旧缓存 / 在途登记
  useEffect(() => {
    requestSeqRef.current += 1;
    cachedRef.current = null;
    pendingRef.current = null;
  }, [providerId]);

  /** 按需拉取明文密钥；成功后缓存，失败时统一提示并返回 null。 */
  const ensurePlain = useCallback(async (): Promise<string | null> => {
    if (!providerId) return null;
    if (cachedRef.current?.providerId === providerId) return cachedRef.current.key;
    const pending = pendingRef.current;
    if (pending?.providerId === providerId) return pending.promise;
    setSnapshot({ providerId, plain: "", loading: true });
    const seq = ++requestSeqRef.current;
    let task: Promise<string | null> | null = null;
    task = (async (): Promise<string | null> => {
      try {
        const key = await fetchProviderApiKey(providerId);
        if (seq !== requestSeqRef.current) return null;
        cachedRef.current = { providerId, key };
        setSnapshot((prev) => (prev.providerId === providerId ? { ...prev, plain: key } : prev));
        return key;
      } catch {
        // 已切换供应商的旧请求失败不再提示，避免干扰新供应商的操作反馈
        if (seq === requestSeqRef.current) message.error(t("modelConfig.apiKeyFetchFailed"));
        return null;
      } finally {
        if (pendingRef.current?.promise === task) {
          pendingRef.current = null;
          if (seq === requestSeqRef.current) {
            setSnapshot((prev) => (prev.providerId === providerId ? { ...prev, loading: false } : prev));
          }
        }
      }
    })();
    pendingRef.current = { providerId, promise: task };
    return task;
  }, [providerId, fetchProviderApiKey, message, t]);

  const copyWithFeedback = useCallback(async (text: string) => {
    if (await copyText(text)) message.success(t("modelConfig.apiKeyCopied"));
    else message.error(t("modelConfig.apiKeyCopyFailed"));
  }, [message, t]);

  const copyKey = useCallback(async () => {
    const key = await ensurePlain();
    if (key !== null) await copyWithFeedback(key);
  }, [ensurePlain, copyWithFeedback]);

  const current = snapshot.providerId === providerId ? snapshot : null;
  return {
    plain: current?.plain ?? "",
    loading: current?.loading ?? false,
    ensurePlain,
    copyWithFeedback,
    copyKey,
  };
}
