import { BuilderCanvas } from "./builder/BuilderCanvas";

interface ModelBuilderViewProps {
  onGenerateCode?: (code: string) => void;
}

export function ModelBuilderView({ onGenerateCode }: ModelBuilderViewProps) {
  return <BuilderCanvas onGenerateCode={onGenerateCode} />;
}
