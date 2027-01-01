/**
 * 账户设置弹窗。
 * 展示当前登录用户的用户名（登录身份，不可修改）与存储用量，修改头像（经裁剪弹窗上传）、
 * Agent 角色入口图片（按原比例压缩上传，可恢复默认）与登录密码，保存后同步更新
 * entities/user 中的用户信息与存储摘要。与模型 / 渠道配置无关。
 */

"use client";

import { AUTH_PASSWORD_MAX_BYTES, AUTH_PASSWORD_MIN_LENGTH, passwordByteLength } from "@leosa/shared/auth";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ResolvedImage } from "@/components/media/ResolvedMedia";
import { CameraOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import { Switch } from "@/components/ui/switch";
import { useAppFeedback } from "@/components/ui/use-app-feedback";
import { uploadOne } from "@/entities/asset";
import { type ProfilePatch, refreshStorage, updateProfile, useCurrentUser, useUserStorage } from "@/entities/user";
import { AGENT_LAUNCHER_DEFAULT_IMAGE } from "@/lib/constants";
import { useNotificationPreferences } from "@/lib/notification-preferences";
import { formatBytes } from "@/lib/utils/format";

import { AgentAvatarImageError, prepareAgentAvatarFile } from "./agent-avatar-image";
import AvatarCropModal from "./AvatarCropModal";

interface Props {
  open: boolean;
  onClose: () => void;
}

export default function SettingsModal({ open, onClose }: Props) {
  const { t } = useTranslation();
  const { message } = useAppFeedback();
  const user = useCurrentUser();
  const storage = useUserStorage();
  const generationNotice = useNotificationPreferences((state) => state.generationNotice);
  const generationSound = useNotificationPreferences((state) => state.generationSound);
  const setGenerationNotice = useNotificationPreferences((state) => state.setGenerationNotice);
  const setGenerationSound = useNotificationPreferences((state) => state.setGenerationSound);
  const fileRef = useRef<HTMLInputElement>(null);
  const agentFileRef = useRef<HTMLInputElement>(null);

  // 头像以存储 key 为真相：提交 key，展示 URL 由渲染期派生
  const [avatarKey, setAvatarKey] = useState<string | null>(null);
  const [agentAvatarKey, setAgentAvatarKey] = useState<string | null>(null);
  const [agentUploading, setAgentUploading] = useState(false);
  const [oldPw, setOldPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [cropOpen, setCropOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  // Resync form fields from user when the modal (re)opens, adjusted during
  // render to avoid cascading renders from the effect.
  const [prevUserKey, setPrevUserKey] = useState<string | null>(null);
  const userKey = open && user ? (user.id ?? null) : null;
  if (userKey !== prevUserKey) {
    setPrevUserKey(userKey);
    if (userKey !== null && user) {
      setAvatarKey(user.avatarKey);
      setAgentAvatarKey(user.agentAvatarKey);
      setOldPw("");
      setNewPw("");
    }
  }
  // 打开时拉新存储摘要：登录后未整页刷新（initialize 一次性）或页面加载后
  // 用量已变化（如其他标签页上传）时，仍能看到当前真实用量
  useEffect(() => {
    if (open) void refreshStorage();
  }, [open]);

  // formatBytes 对 0 / null 返回空串：0 归一为 "0 B"；quotaBytes 为 null 即不限量
  const storageText = storage
    ? `${formatBytes(storage.usedBytes) || "0 B"} / ${storage.quotaBytes === null ? t("auth.storageUnlimited") : formatBytes(storage.quotaBytes)}`
    : "—";

  const handleSave = async () => {
    setSaving(true);
    try {
      const body: ProfilePatch = {};
      if (avatarKey && avatarKey !== user?.avatarKey) body.avatarKey = avatarKey;
      if (agentAvatarKey !== (user?.agentAvatarKey ?? null)) body.agentAvatarKey = agentAvatarKey;
      // 密码不做 trim：纯空格也是用户输入，按原始值提交并由长度规则校验
      if (newPw.length > 0) {
        if (newPw.length < AUTH_PASSWORD_MIN_LENGTH) { message.error(t("error.auth.password_length")); return; }
        if (passwordByteLength(newPw) > AUTH_PASSWORD_MAX_BYTES) { message.error(t("error.auth.password_too_long")); return; }
        if (!oldPw) { message.error(t("auth.oldPwRequired")); return; }
        body.password = newPw;
        body.oldPassword = oldPw;
      }
      if (Object.keys(body).length === 0) { message.info(t("auth.nothingToSave")); return; }
      const updated = await updateProfile(body);
      // 保存失败时命令抛 ApiError，由外层 catch 提示且不关弹窗
      if (!updated) { message.error(t("auth.saveFailed")); return; }
      message.success(t("common.saved"));
      onClose();
    } catch (e: unknown) { message.error(e instanceof Error ? e.message : t("auth.saveFailed")); }
    finally { setSaving(false); }
  };

  const handleAgentAvatarChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setAgentUploading(true);
    try {
      let prepared: { blob: Blob; filename: string };
      try {
        prepared = await prepareAgentAvatarFile(file);
      } catch (error) {
        if (error instanceof AgentAvatarImageError && error.code === "gif_too_large") {
          message.error(t("auth.agentAvatarGifTooLarge"));
        } else if (error instanceof AgentAvatarImageError && error.code === "gif_dimensions_too_large") {
          message.error(t("auth.agentAvatarGifDimensionsTooLarge"));
        } else {
          message.error(t("auth.agentAvatarLoadFailed"));
        }
        return;
      }
      const result = await uploadOne(prepared.blob, prepared.filename, "derived");
      if (result?.key) {
        setAgentAvatarKey(result.key);
        message.success(t("auth.agentAvatarUploaded"));
      } else {
        message.error(t("auth.agentAvatarUploadFailed"));
      }
    } catch {
      message.error(t("auth.agentAvatarUploadFailed"));
    } finally {
      setAgentUploading(false);
    }
  };

  const defaultAgentPreview = (
    // 静态资源不走托管解析，直接按原比例展示
    // eslint-disable-next-line @next/next/no-img-element
    <img src={AGENT_LAUNCHER_DEFAULT_IMAGE} alt="" className="h-full w-full object-contain" />
  );

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-[480px]">
        <DialogHeader className="border-b bg-muted/20 px-6 py-6">
          <DialogTitle>{t("auth.accountSettings")}</DialogTitle>
        </DialogHeader>
        <div className="max-h-[min(720px,calc(100vh-8rem))] overflow-y-auto px-6 py-6">
          <section className="flex items-center gap-4 rounded-lg border border-border bg-muted/20 p-4">
            <Button
              type="button"
              variant="default"
              className="group relative size-24 shrink-0 overflow-hidden rounded-full p-0 text-3xl font-bold ring-1 ring-border hover:ring-2 hover:ring-ring focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => fileRef.current?.click()}
              aria-label={t("auth.clickUpload")}
            >
              <ResolvedImage
                value={avatarKey}
                alt=""
                className="h-full w-full object-cover"
                fallback={user?.username?.[0]?.toUpperCase() || "U"}
              />
              <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                <CameraOutlined className="text-lg" />
              </span>
            </Button>
            <div className="min-w-0 space-y-1">
              <div className="truncate text-sm font-medium text-foreground">{user?.username || t("auth.defaultUser")}</div>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) {
                  setCropFile(f);
                  setCropOpen(true);
                }
              }}
            />
          </section>

          <section className="mt-6 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="settings-username" className="text-xs text-muted-foreground">{t("auth.username")}</Label>
              <Input id="settings-username" value={user?.username ?? ""} disabled />
            </div>
            <div className="space-y-2">
              <Label htmlFor="settings-storage" className="text-xs text-muted-foreground">{t("auth.storageUsage")}</Label>
              <Input id="settings-storage" value={storageText} disabled readOnly />
            </div>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="settings-current-password" className="text-xs text-muted-foreground">{t("auth.currentPassword")}</Label>
                <PasswordInput
                  id="settings-current-password"
                  placeholder={t("auth.oldPwRequired")}
                  value={oldPw}
                  onChange={(e) => setOldPw(e.target.value)}
                  showLabel={t("auth.login.showPassword")}
                  hideLabel={t("auth.login.hidePassword")}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="settings-new-password" className="text-xs text-muted-foreground">{t("auth.newPassword")}</Label>
                <PasswordInput
                  id="settings-new-password"
                  placeholder={t("auth.keepBlank")}
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  showLabel={t("auth.login.showPassword")}
                  hideLabel={t("auth.login.hidePassword")}
                />
              </div>
            </div>
          </section>

          <section className="mt-6 space-y-3 border-t border-border pt-6">
            <div className="space-y-1">
              <h3 className="text-sm font-medium text-foreground">{t("auth.agentAvatarTitle")}</h3>
              <p className="text-xs text-muted-foreground">{t("auth.agentAvatarDescription")}</p>
            </div>
            <div className="flex items-center gap-4 rounded-lg border border-border bg-muted/20 p-4">
              <div className="flex h-28 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-background/60 p-1">
                {agentAvatarKey ? (
                  <ResolvedImage value={agentAvatarKey} alt="" className="h-full w-full object-contain" fallback={defaultAgentPreview} />
                ) : (
                  defaultAgentPreview
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={saving || agentUploading}
                    loading={agentUploading}
                    onClick={() => agentFileRef.current?.click()}
                  >
                    {t("auth.uploadAgentAvatar")}
                  </Button>
                  {agentAvatarKey && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={saving || agentUploading}
                      onClick={() => setAgentAvatarKey(null)}
                    >
                      {t("auth.restoreDefaultAgentAvatar")}
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">{t("auth.agentAvatarHint")}</p>
              </div>
              <input
                ref={agentFileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/avif,image/gif"
                className="hidden"
                onChange={(e) => { void handleAgentAvatarChange(e); }}
              />
            </div>
          </section>

          <section className="mt-6 space-y-3 border-t border-border pt-6">
            <div className="space-y-1">
              <h3 className="text-sm font-medium text-foreground">{t("notifications.title")}</h3>
              <p className="text-xs text-muted-foreground">{t("notifications.description")}</p>
            </div>
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <Label htmlFor="settings-generation-notice" className="text-sm text-foreground">
                  {t("notifications.generationNotice")}
                </Label>
                <p className="text-xs text-muted-foreground">{t("notifications.generationNoticeDescription")}</p>
              </div>
              <Switch
                id="settings-generation-notice"
                checked={generationNotice}
                onCheckedChange={setGenerationNotice}
                aria-label={t("notifications.generationNotice")}
              />
            </div>
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <Label htmlFor="settings-generation-sound" className="text-sm text-foreground">
                  {t("notifications.generationSound")}
                </Label>
                <p className="text-xs text-muted-foreground">{t("notifications.generationSoundDescription")}</p>
              </div>
              <Switch
                id="settings-generation-sound"
                checked={generationNotice && generationSound}
                disabled={!generationNotice}
                onCheckedChange={setGenerationSound}
                aria-label={t("notifications.generationSound")}
              />
            </div>
          </section>
        </div>
        <DialogFooter className="border-t bg-muted/20 px-6 py-4 sm:justify-end">
          <DialogClose asChild>
            <Button type="button" variant="outline" disabled={saving}>{t("common.cancel")}</Button>
          </DialogClose>
          <Button type="button" variant="default" onClick={handleSave} loading={saving} disabled={agentUploading}>{t("auth.saveChanges")}</Button>
        </DialogFooter>
        <AvatarCropModal open={cropOpen} file={cropFile} onDone={(key) => { setAvatarKey(key); setCropOpen(false); }} onClose={() => setCropOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}
