"use client";

import {
  ADMIN_LIST_PAGE_SIZES,
  type AdminListPageSize,
  isAdminListPageSize,
} from "@leosa/shared/admin";
import { useTranslation } from "react-i18next";

import { LeftOutlined, RightOutlined } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

import { formatCount } from "../format";

interface Props {
  page: number;
  pageSize: AdminListPageSize;
  total: number;
  fetching: boolean;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: AdminListPageSize) => void;
  className?: string;
}

/** 管理列表统一分页条：范围摘要、每页条数、页码与上一页 / 下一页。 */
export function AdminListPagination({
  page,
  pageSize,
  total,
  fetching,
  onPageChange,
  onPageSizeChange,
  className,
}: Props) {
  const { t } = useTranslation();
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);

  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-xs text-muted-foreground",
        className,
      )}
    >
      <span className="whitespace-nowrap">
        {t("admin.pagination.summary", {
          start,
          end,
          total: formatCount(total),
        })}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={String(pageSize)}
          onValueChange={(value) => {
            const next = Number(value);
            if (isAdminListPageSize(next)) onPageSizeChange(next);
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-[116px] text-xs"
            aria-label={t("admin.pagination.pageSize")}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ADMIN_LIST_PAGE_SIZES.map((size) => (
              <SelectItem key={size} value={String(size)} className="text-xs">
                {t("admin.pagination.pageSizeOption", { size })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="px-1 whitespace-nowrap tabular-nums">
          {t("admin.pagination.page", { page, totalPages })}
        </span>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label={t("admin.pagination.prev")}
          disabled={page <= 1 || fetching}
          onClick={() => onPageChange(Math.max(1, page - 1))}
        >
          <LeftOutlined />
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label={t("admin.pagination.next")}
          disabled={page >= totalPages || fetching}
          onClick={() => onPageChange(Math.min(totalPages, page + 1))}
        >
          <RightOutlined />
        </Button>
      </div>
    </div>
  );
}
