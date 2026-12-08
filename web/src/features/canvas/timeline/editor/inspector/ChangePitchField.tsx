"use client";

import { useTranslation } from "react-i18next";

import { Switch } from "@/components/ui/switch";

export interface ChangePitchFieldProps {
  /** 有效音高策略；true 表示变速时保持音高（开关关闭） */
  maintainPitch: boolean;
  editable: boolean;
  onChange: (maintainPitch: boolean) => void;
}

/**
 * 检查器「声音变调」开关：`checked = !maintainPitch`，默认关闭（保持音高）。
 * 切换只写 `maintainPitch`，不改变时长、布局或涟漪（规则 8.2）。
 */
export function ChangePitchField({ maintainPitch, editable, onChange }: ChangePitchFieldProps) {
  const { t } = useTranslation();
  const label = t("timeline.inspector.changePitch");
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <Switch
        aria-label={label}
        checked={!maintainPitch}
        disabled={!editable}
        onCheckedChange={(checked) => onChange(!checked)}
      />
    </div>
  );
}
