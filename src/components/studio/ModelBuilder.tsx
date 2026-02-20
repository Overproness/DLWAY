import { BuilderCanvas } from "./builder/BuilderCanvas";
import type { DataSource } from "./DataHub";

interface ModelBuilderViewProps {
  onGenerateCode?: (code: string) => void;
  sharedDataset?: DataSource | null;
}

export function ModelBuilderView({ onGenerateCode, sharedDataset }: ModelBuilderViewProps) {
  return <BuilderCanvas onGenerateCode={onGenerateCode} sharedDataset={sharedDataset} />;
}
