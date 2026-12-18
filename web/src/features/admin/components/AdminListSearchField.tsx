"use client";

import { ADMIN_LIST_SEARCH_MAX_LENGTH } from "@leosa/shared/admin";

import { SearchOutlined } from "@/components/ui/AppIcon";
import { Input } from "@/components/ui/input";

interface Props {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
}

export function AdminListSearchField({ value, onChange, placeholder, ariaLabel }: Props) {
  return (
    <div className="relative min-w-[200px] flex-1 sm:max-w-[300px]">
      <SearchOutlined className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-sm text-muted-foreground" />
      <Input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        maxLength={ADMIN_LIST_SEARCH_MAX_LENGTH}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="h-8 pl-8 text-[13px]"
      />
    </div>
  );
}
