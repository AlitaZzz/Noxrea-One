/**
 * 生成面板参数浮层（图片 / 视频 / 文本面板共用）：
 * 触发器展示参数摘要，浮层内按目录选项 schema 的参数字段渲染控件。
 */
"use client";

import ModelParamFields from "@/components/model/ModelParamFields";
import { ParamsIcon } from "@/components/ui/AppIcon";
import { Button } from "@/components/ui/button";
import { type ParamFieldView,ParamSummary } from "@/components/ui/ParamFields";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

interface Props {
  /** 是否已选中可用模型（未选中时浮层提示先选模型） */
  hasModel: boolean;
  /** 模型参数配置的展示描述（无可用字段时为空列表） */
  fields: ParamFieldView[];
  /** 触发器参数摘要使用的展示描述（无可用字段时为空列表） */
  summaryFields: ParamFieldView[];
  values: Record<string, unknown>;
  onChange: (name: string, value: unknown) => void;
}

export default function GenerationParamsPopover({
  hasModel,
  fields,
  summaryFields,
  values,
  onChange,
}: Props) {
  if (fields.length === 0) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost" className="shrink-0 gap-1">
          <ParamsIcon className="size-4 shrink-0" />
          <ParamSummary fields={summaryFields} values={values} />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" className="w-[360px] max-w-[calc(100vw-2rem)] p-3">
        <ModelParamFields hasModel={hasModel} fields={fields} values={values} onChange={onChange} />
      </PopoverContent>
    </Popover>
  );
}
