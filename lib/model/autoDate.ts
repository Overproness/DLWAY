// Auto date/time: a hidden date table for every date column that has none, so any date column can be broken into Year > Quarter > Month > Day without anyone building a Date table first
// (what Power BI does when "Auto date/time" is on). It is added to the definition as calculated tables, calculated columns, a relationship and a hierarchy.

import type { CalculatedColumnDef, CalculatedTableDef, HierarchyDef, ModelDefinition, RelationshipDef } from "./types";

export interface AutoDateOptions {
  /** The date columns to make tables for; every date column of the model's tables by default. */
  columns?: { table: string; column: string }[];
}

export const autoDateTableName = (table: string, column: string): string => `LocalDateTable_${table}_${column}`;

export function withAutoDateTime(def: ModelDefinition, options: AutoDateOptions = {}): ModelDefinition {
  const targets = options.columns ?? def.tables.flatMap((t) => t.columns.filter((c) => c.type === "date" && t.name !== def.dateTable?.table).map((c) => ({ table: t.name, column: c.name })));
  const calculatedTables: CalculatedTableDef[] = [...(def.calculatedTables ?? [])];
  const calculatedColumns: CalculatedColumnDef[] = [...(def.calculatedColumns ?? [])];
  const relationships: RelationshipDef[] = [...def.relationships];
  const hierarchies: HierarchyDef[] = [...(def.hierarchies ?? [])];
  for (const { table, column } of targets) {
    const name = autoDateTableName(table, column);
    if (calculatedTables.some((t) => t.name === name)) continue;
    const ref = `'${table}'[${column}]`;
    calculatedTables.push({ name, expression: `CALENDAR(DATE(YEAR(MIN(${ref})), 1, 1), DATE(YEAR(MAX(${ref})), 12, 31))`, hidden: true });
    const col = (n: string, expression: string, sortByColumn?: string): CalculatedColumnDef => ({ table: name, name: n, expression, sortByColumn, hidden: false });
    calculatedColumns.push(
      col("Year", "YEAR([Date])"),
      col("MonthNo", "MONTH([Date])"),
      col("Month", 'FORMAT([Date], "MMM")', "MonthNo"),
      col("QuarterNo", "QUARTER([Date])"),
      col("Quarter", '"Q" & QUARTER([Date])', "QuarterNo"),
      col("Day", "DAY([Date])"),
    );
    relationships.push({ many: { table, column }, one: { table: name, column: "Date" } });
    hierarchies.push({ table: name, name: "Date Hierarchy", levels: ["Year", "Quarter", "Month", "Day"] });
  }
  return { ...def, calculatedTables, calculatedColumns, relationships, hierarchies };
}
