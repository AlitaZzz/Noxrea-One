"use client";

import { cn } from "cn";
import { memo } from "react";

import { AspectRatioIcon } from "@/components/ui/AppIcon";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

export interface ParamOptionView {
  value: string | number | boolean;
  label: string;
  aspectRatio?: { width: number; height: number };
  /** 无固定宽高比时在比例图标槽内渲染的近似比例图标 */
  ratioIcon?: "auto";
  /** 选中该选项时展示的说明文本 */
  description?: string;
}

/** Display data is resolved by the caller; this renderer has no model conventions. */
export interface ParamFieldView {
  name: string;
  type: "segmented" | "select" | "ratio" | "slider" | "switch" | "number" | "text" | "textarea";
  label: string;
  options?: ParamOptionView[];
  defaultValue?: string | number | boolean;
  min?: number;
  max?: number;
  step?: number;
  maxLength?: number;
  unit?: string;
  formatValue: (value: unknown) => string;
}

interface ParamFieldsProps {
  fields: ParamFieldView[];
  values: Record<string, unknown>;
  onChange: (name: string, value: unknown) => void;
}

const ParamFields = memo(function ParamFields({ fields, values, onChange }: ParamFieldsProps) {
  return (
    <div className="flex flex-col gap-4">
      {fields.map((field) => (
        <div key={field.name}>
          <div className="mb-1.5 text-xs text-muted-foreground">{field.label}</div>
          <FieldControl field={field} value={values[field.name]} onChange={(v) => onChange(field.name, v)} />
        </div>
      ))}
    </div>
  );
});

export default ParamFields;

function FieldControl({ field, value, onChange }: {
  field: ParamFieldView;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  if (field.type === "slider" || field.type === "number") {
    const num = typeof value === "number" ? value : typeof field.defaultValue === "number" ? field.defaultValue : undefined;
    if (field.type === "number") {
      return (
        <NumberInput
          min={field.min} max={field.max} step={field.step} value={num}
          onChange={(v) => onChange(v)}
        />
      );
    }
    return (
      <div className="flex items-center gap-3">
        <Slider min={field.min} max={field.max} step={field.step}
          value={num === undefined ? undefined : [num]}
          defaultValue={num === undefined ? [field.min ?? 0] : undefined}
          onValueChange={([next]) => onChange(next)} className="flex-1" />
        <NumberInput
          variant="compact"
          className="w-auto min-w-12 shrink-0 [&>input]:w-9"
          min={field.min} max={field.max} step={field.step} value={num}
          suffix={field.unit || undefined}
          onChange={(v) => { if (v !== null) onChange(v); }}
        />
      </div>
    );
  }

  if (field.type === "switch") {
    return (
      <div className="flex justify-end">
        <Switch checked={Boolean(value)} onCheckedChange={onChange} aria-label={field.label} />
      </div>
    );
  }

  if (field.type === "text" || field.type === "textarea") {
    const text = typeof value === "string"
      ? value
      : typeof field.defaultValue === "string"
        ? field.defaultValue
        : "";
    if (field.type === "textarea") {
      return (
        <Textarea
          rows={3}
          value={text}
          maxLength={field.maxLength}
          aria-label={field.label}
          onChange={(event) => onChange(event.target.value)}
        />
      );
    }
    return (
      <Input
        type="text"
        value={text}
        maxLength={field.maxLength}
        aria-label={field.label}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  }

  const options = field.options ?? [];
  const isRatio = field.type === "ratio";
  if (options.length === 0) return null;

  const useToggleGroup = field.type === "segmented"
    || field.type === "ratio"
    || (field.type === "select" && options.length <= 4 && options.every((option) => option.label.length <= 12));

  if (field.type === "select" && !useToggleGroup) {
    const selected = value === undefined || value === null ? undefined : String(value);
    return (
      <Select
        value={selected}
        onValueChange={(next) => {
          const option = options.find((candidate) => String(candidate.value) === next);
          if (option) onChange(option.value);
        }}
      >
        <SelectTrigger className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={String(option.value)} value={String(option.value)}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  const selectedOption = options.find((option) => String(option.value) === String(value));

  const handleValueChange = (next: string) => {
    if (!next) return;
    const option = options.find((candidate) => String(candidate.value) === next);
    if (option) onChange(option.value);
  };

  return (
    <div className="space-y-1.5">
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        spacing={2}
        value={value === undefined || value === null ? undefined : String(value)}
        onValueChange={handleValueChange}
        className="grid w-full"
        style={{ gridTemplateColumns: `repeat(${isRatio ? 5 : Math.min(options.length, 4)}, minmax(0, 1fr))` }}
      >
        {options.map((option) => {
          const active = value === option.value;
          const ratio = option.aspectRatio;
          const max = ratio ? Math.max(ratio.width, ratio.height) : 1;
          return (
            <ToggleGroupItem
              key={String(option.value)}
              value={String(option.value)}
              className={cn(
                "h-auto min-h-9 w-full whitespace-normal px-2 py-1",
                isRatio && "min-h-12 flex-col gap-1 px-0.5 py-2",
              )}
              aria-label={option.label}
            >
              {isRatio && (ratio || option.ratioIcon === "auto") && (
                <span className="flex h-5 items-center justify-center">
                  {ratio ? (
                    <span className={cn("border", active ? "border-foreground" : "border-input")} style={{
                      width: Math.max(4, Math.round(18 * ratio.width / max)),
                      height: Math.max(4, Math.round(18 * ratio.height / max)),
                    }} />
                  ) : (
                    <AspectRatioIcon
                      className={active ? "text-foreground" : "text-input"}
                      style={{ width: 20, height: 20 }}
                    />
                  )}
                </span>
              )}
              <span className={isRatio ? "text-xs leading-none" : undefined}>{option.label}</span>
            </ToggleGroupItem>
          );
        })}
      </ToggleGroup>
      {selectedOption?.description ? (
        <div className="text-xs text-muted-foreground">{selectedOption.description}</div>
      ) : null}
    </div>
  );
}

export const ParamSummary = memo(function ParamSummary({ fields, values }: Pick<ParamFieldsProps, "fields" | "values">) {
  const rendered = fields.flatMap((field) => {
    const value = values[field.name];
    return value === undefined || value === null || value === "" ? [] : [field.formatValue(value)];
  });
  return <>{rendered.join(" · ")}</>;
});
