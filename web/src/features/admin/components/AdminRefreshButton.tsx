"use client";

import { ReloadOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";

/** 管理后台标题区刷新按钮：仅图标，加载中显示旋转进度并禁用。 */
export function AdminRefreshButton({
  label,
  busy,
  disabled = false,
  onClick,
}: {
  label: string;
  busy: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant="outline"
      size="icon-sm"
      aria-label={label}
      loading={busy}
      disabled={disabled}
      onClick={onClick}
    >
      <ReloadOutlined />
    </Button>
  );
}
