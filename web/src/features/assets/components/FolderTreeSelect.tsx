"use client";

import { useCallback } from "react";
import { useTranslation } from "react-i18next";

import { TreeSelect } from "@/components/ui/tree-select";
import type { AssetFolder } from "@/entities/asset";

import { useFolderTree } from "../hooks/use-folder-tree";
import { splitMatch } from "../hooks/use-tree-match";

interface FolderTreeSelectProps {
  folders: AssetFolder[] | undefined;
  value: string | null | undefined;
  onChange: (value: string | undefined) => void;
  /** 当前所在位置禁选（待分类视作根目录） */
  disabledId?: string;
  placeholder: string;
  searchQuery: string;
  onSearch: (query: string) => void;
}

/**
 * 位置选择器（上传弹窗保存位置 / 移动弹窗目标文件夹共用）：
 * 个人资产库为根 + 普通文件夹递归，可搜索折叠，命中片段高亮。
 */
export default function FolderTreeSelect({
  folders,
  value,
  onChange,
  disabledId,
  placeholder,
  searchQuery,
  onSearch,
}: FolderTreeSelectProps) {
  const { t } = useTranslation();
  const renderTitle = useCallback((name: string) => {
    const m = splitMatch(name, searchQuery);
    if (!m) return <>{name}</>;
    return (
      <>
        {m.pre}
        <span className="app-tree-match">{m.hit}</span>
        {m.post}
      </>
    );
  }, [searchQuery]);
  const nodes = useFolderTree(folders, renderTitle, disabledId);

  return (
    <TreeSelect
      value={value ?? null}
      onChange={onChange}
      placeholder={placeholder}
      searchPlaceholder={t("asset.folderSearchPlaceholder")}
      allowClear
      searchable
      emptyContent={t("common.noData")}
      onSearch={onSearch}
      expandAll
      popupHeight={280}
      nodes={nodes}
    />
  );
}
