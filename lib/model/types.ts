// The semantic model: tables of data, how they relate, and the named calculations written on top of them (measures, calculated columns and tables, hierarchies, calculation groups,
// security roles). A plain description, saved as it is; lib/model/model.ts compiles it into something that can be queried.

/** A cell. `null` is DAX's BLANK. Dates are numbers of days since 1899-12-30 (the way DAX and Excel keep them), shown as dates because the column says they are. */
export type Cell = number | string | boolean | null;

export type ColumnType = "number" | "text" | "boolean" | "date";

export interface ModelColumn {
  name: string;
  type: ColumnType;
  values: Cell[];
  hidden?: boolean;
  description?: string;
  /** Another column of the table that gives this one its order: Month name sorted by Month number. */
  sortByColumn?: string;
  /** How a visual adds the column up when it is dropped on one: `none` for an id that must not be summed. */
  summarizeBy?: "sum" | "average" | "min" | "max" | "count" | "distinctCount" | "none";
  /** What the values mean: City, Country, Latitude, Longitude, Url, ImageUrl, Barcode… */
  dataCategory?: string;
  /** The column's own display format string. */
  format?: string;
  isKey?: boolean;
  displayFolder?: string;
}

export interface ModelTable {
  name: string;
  columns: ModelColumn[];
  rowCount: number;
  hidden?: boolean;
  description?: string;
  /** The date column of a table marked as the date table: time-intelligence functions read it. */
  dateColumn?: string;
}

export interface ColumnRef {
  table: string;
  column: string;
}

export type CrossFilter = "single" | "both";

export interface RelationshipDef {
  id?: string;
  /** The many side (the foreign key). */
  many: ColumnRef;
  /** The one side (the key). */
  one: ColumnRef;
  cardinality?: "many-to-one" | "one-to-one" | "many-to-many";
  crossFilter?: CrossFilter;
  /** An inactive relationship only works inside USERELATIONSHIP. Default true. */
  active?: boolean;
}

export interface MeasureDef {
  name: string;
  expression: string;
  /** The table the measure is shown in. Measures have one model-wide namespace whatever table they sit in. */
  table?: string;
  format?: string;
  /** A DAX expression giving the format string (dynamic format strings). */
  formatExpression?: string;
  description?: string;
  displayFolder?: string;
  hidden?: boolean;
  /** Other names a question can use for it ("revenue"). */
  synonyms?: string[];
  /** A KPI on the measure: its value against a target (a measure, or an expression) and the ratios that say good, so-so, bad. */
  kpi?: { target?: string; goalExpression?: string; thresholds?: [number, number]; direction?: "higher-better" | "lower-better" };
}

export interface CalculatedColumnDef {
  table: string;
  name: string;
  expression: string;
  type?: ColumnType;
  hidden?: boolean;
  format?: string;
  sortByColumn?: string;
}

export interface CalculatedTableDef {
  name: string;
  expression: string;
  hidden?: boolean;
}

export interface HierarchyDef {
  table: string;
  name: string;
  /** Column names, top level first. */
  levels: string[];
}

export interface CalculationItemDef {
  name: string;
  /** Written with SELECTEDMEASURE(). */
  expression: string;
  formatExpression?: string;
  ordinal?: number;
}

export interface CalculationGroupDef {
  /** The table the group is. */
  name: string;
  /** Its one column; the table name by default. */
  column?: string;
  /** The group with the higher precedence is applied first (wraps the others). */
  precedence?: number;
  items: CalculationItemDef[];
}

export interface FieldParameterDef {
  /** The table. */
  name: string;
  /** Its items: a label, the field it stands for (`Customer[region]` for a column, `[Sales]` for a measure) and the order. */
  items: { label: string; field: string; order?: number }[];
}

export interface RoleDef {
  name: string;
  /** One DAX condition per table; a row stays when it is true. */
  tableFilters: { table: string; expression: string }[];
  /** Tables, columns or measures a member of the role cannot see ("Orders", "Product[unit_cost]", "[Cost]"). */
  hidden?: string[];
}

export interface PerspectiveDef {
  name: string;
  tables: string[];
}

export interface ModelDefinition {
  name?: string;
  /** The table marked as the date table and its date column (a calculated table cannot carry the mark itself). */
  dateTable?: { table: string; column: string };
  /** A visual that drops a number column on its values well makes a measure of it on the fly (an implicit measure); true says to make people write measures instead. */
  discourageImplicitMeasures?: boolean;
  /** The cultures the model has translated names for (`translations` has the names). */
  defaultCulture?: string;
  tables: ModelTable[];
  relationships: RelationshipDef[];
  measures?: MeasureDef[];
  calculatedColumns?: CalculatedColumnDef[];
  calculatedTables?: CalculatedTableDef[];
  hierarchies?: HierarchyDef[];
  calculationGroups?: CalculationGroupDef[];
  fieldParameters?: FieldParameterDef[];
  roles?: RoleDef[];
  perspectives?: PerspectiveDef[];
  /** Translated names: `{ fr: { "Sales": "Ventes", "Customer[region]": "Région" } }`. */
  translations?: Record<string, Record<string, string>>;
}
