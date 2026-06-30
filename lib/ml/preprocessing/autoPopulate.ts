import type { DatasetSchema } from "./columnSchema";
import type { ColumnType, PipelineStep, Transform } from "./types";
import { computeStepBinding } from "./columnBindingEngine";

const ALL_TYPES: ColumnType[] = ["float64", "int64", "string", "boolean", "datetime", "unknown"];

function applicableColumns(transform: Transform, schema: DatasetSchema, paramName: string): string[] {
  const field = transform.paramsSchema.properties[paramName];
  const accepted = field.acceptedColumnTypes?.length ? field.acceptedColumnTypes : ALL_TYPES;
  return schema.columns
    .filter((column) => accepted.includes(column.type))
    .map((column) => column.name)
    .slice(0, field.maxColumns ?? undefined);
}

function isColumnParam(field: Transform["paramsSchema"]["properties"][string]): boolean {
  return field.type === "columns" || (field.type === "multiselect" && !field.enum);
}

export function autoPopulateColumnParams(
  step: PipelineStep,
  transform: Transform,
  schema: DatasetSchema | null,
): PipelineStep {
  if (!schema) return { ...step, columnBinding: computeStepBinding(step, transform) };

  const params = { ...step.params };

  for (const [paramName, field] of Object.entries(transform.paramsSchema.properties)) {
    if (!isColumnParam(field)) continue;
    const current = params[paramName];
    const hasValue = Array.isArray(current) ? current.length > 0 : typeof current === "string" && current.length > 0;
    if (hasValue || field.allowNewColumn) continue;

    const columns = applicableColumns(transform, schema, paramName);
    if (field.type === "columns") {
      if (columns[0]) params[paramName] = columns[0];
    } else {
      const min = field.minColumns ?? 0;
      if (columns.length >= min) params[paramName] = columns;
    }
  }

  const populated = { ...step, params };
  return { ...populated, columnBinding: computeStepBinding(populated, transform) };
}

export function countApplicableColumns(transform: Transform, schema: DatasetSchema): number {
  const columnFields = Object.entries(transform.paramsSchema.properties).filter(
    ([, field]) => isColumnParam(field),
  );
  if (!columnFields.length) return schema.columns.length;

  const accepted = new Set<ColumnType>();
  for (const [, field] of columnFields) {
    const types = field.acceptedColumnTypes?.length ? field.acceptedColumnTypes : ALL_TYPES;
    types.forEach((type) => accepted.add(type));
  }
  return schema.columns.filter((column) => accepted.has(column.type)).length;
}
