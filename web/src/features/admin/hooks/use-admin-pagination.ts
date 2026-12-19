import {
  ADMIN_LIST_DEFAULT_PAGE_SIZE,
  type AdminListPageSize,
} from "@leosa/shared/admin";
import { useCallback, useState } from "react";

/**
 * 管理列表分页状态：页码、每页条数与越界回退。
 * 数据加载后调用 `clampPage(total)`：数据量变化（筛选或状态翻转）导致当前页越界时，
 * 渲染期按官方模式调整同组件状态，React 会立即以新页码重渲染，不会提交越界页。
 */
export function useAdminPagination() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<AdminListPageSize>(ADMIN_LIST_DEFAULT_PAGE_SIZE);

  const resetPage = useCallback(() => setPage(1), []);
  const changePageSize = useCallback((next: AdminListPageSize) => {
    setPageSize(next);
    setPage(1);
  }, []);
  const clampPage = useCallback(
    (total: number) => {
      const maxPage = Math.max(1, Math.ceil(total / pageSize));
      if (page > maxPage) setPage(maxPage);
    },
    [page, pageSize],
  );

  return { page, setPage, pageSize, changePageSize, resetPage, clampPage };
}
