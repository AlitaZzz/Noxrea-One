import { useTranslation } from "react-i18next";

import ParamFields, { type ParamFieldView } from "@/components/ui/ParamFields";

interface ModelParamFieldsProps {
  hasModel: boolean;
  fields: ParamFieldView[];
  values: Record<string, unknown>;
  onChange: (name: string, value: unknown) => void;
}

export default function ModelParamFields({ hasModel, fields, values, onChange }: ModelParamFieldsProps) {
  const { t } = useTranslation();
  if (hasModel && fields.length > 0) {
    return <ParamFields fields={fields} values={values} onChange={onChange} />;
  }
  const emptyMessage = !hasModel ? "modelConfig.selectModelForParams" : "modelConfig.emptyParams";
  return (
    <p role="status" className="py-2 text-center text-sm text-muted-foreground">
      {t(emptyMessage)}
    </p>
  );
}
