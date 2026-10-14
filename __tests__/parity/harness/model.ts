// GlobalMart Mini as a semantic model (P07): the star around Orders, the Date table made with DAX's CALENDAR, the measures of the P07 table, the hierarchy of employees, a role per region.
import { SemanticModel } from "../../../lib/model/semantic";
import { tableFromFrame } from "../../../lib/model/fromFrames";
import type { ModelDefinition, MeasureDef, CalculatedColumnDef, ModelTable } from "../../../lib/model/types";
import type { EngineHandle } from "../../../lib/dataHub/engine/types";
import type { MiniTable } from "../fixtures/globalmartMini";
import { cleanCustomers } from "./enriched";
import { frameOf } from "./engine";
import { runOnFrame, step } from "./recipe";

type Readers = Record<MiniTable, string>;

export const DATE_COLUMNS: CalculatedColumnDef[] = [
  { table: "Date", name: "Year", expression: "YEAR([Date])" },
  { table: "Date", name: "Quarter", expression: '"Q" & QUARTER([Date])' },
  { table: "Date", name: "Year-Quarter", expression: 'YEAR([Date]) & "-Q" & QUARTER([Date])' },
  { table: "Date", name: "Month #", expression: "MONTH([Date])" },
  { table: "Date", name: "Month", expression: 'FORMAT([Date], "MMM")', sortByColumn: "Month #" },
  { table: "Date", name: "Month Long", expression: 'FORMAT([Date], "MMMM")' },
  { table: "Date", name: "Year-Month", expression: 'FORMAT([Date], "yyyy-MM")' },
  { table: "Date", name: "Day", expression: "DAY([Date])" },
  { table: "Date", name: "Weekday #", expression: "WEEKDAY([Date], 2)" },
  { table: "Date", name: "Weekday", expression: 'FORMAT([Date], "dddd")', sortByColumn: "Weekday #" },
  { table: "Date", name: "ISO Week", expression: "WEEKNUM([Date], 21)" },
  { table: "Date", name: "ISO Year", expression: "YEAR([Date] - WEEKDAY([Date], 2) + 4)" },
  { table: "Date", name: "US Week", expression: "WEEKNUM([Date], 1)" },
  { table: "Date", name: "Day of Year", expression: "[Date] - DATE(YEAR([Date]), 1, 1) + 1" },
  { table: "Date", name: "Is Weekend", expression: "WEEKDAY([Date], 2) > 5" },
  { table: "Date", name: "Fiscal Year", expression: '"FY" & (YEAR([Date]) + IF(MONTH([Date]) >= 4, 1, 0))' },
  { table: "Date", name: "Fiscal Quarter", expression: '"Q" & (INT(MOD(MONTH([Date]) - 4, 12) / 3) + 1)' },
];

export const MEASURES: MeasureDef[] = [
  { name: "Gross Sales", expression: "SUMX(Orders, Orders[qty] * Orders[unit_price])", format: "$#,0" },
  { name: "Sales", expression: "SUMX(Orders, Orders[qty] * Orders[unit_price] * (1 - Orders[discount]))", format: "$#,0" },
  { name: "Sales (excl. cancelled)", expression: 'CALCULATE([Sales], Orders[status] <> "Cancelled")', format: "$#,0" },
  { name: "Cost", expression: "SUMX(Orders, Orders[qty] * RELATED(Product[unit_cost]))" },
  { name: "Profit", expression: "[Sales] - [Cost]" },
  { name: "Margin %", expression: "DIVIDE([Profit], [Sales])", format: "0.00%" },
  { name: "Refunds", expression: "SUM(Returns[refund_amount])" },
  { name: "Net Sales", expression: "[Sales (excl. cancelled)] - [Refunds]" },
  { name: "Orders", expression: "COUNTROWS(Orders)" },
  { name: "Orders excl. cancelled", expression: 'CALCULATE(COUNTROWS(Orders), Orders[status] <> "Cancelled")' },
  { name: "Customers", expression: "DISTINCTCOUNT(Orders[cust_id])" },
  { name: "AOV", expression: "DIVIDE([Sales], [Orders])" },
  { name: "Return Rate", expression: "DIVIDE(COUNTROWS(Returns), [Orders excl. cancelled])", format: "0.00%" },
  { name: "% of Grand Total", expression: "DIVIDE([Sales], CALCULATE([Sales], ALL(Customer)))", format: "0.00%" },
  { name: "Target", expression: "SUM(Targets[target])" },
  { name: "Attainment", expression: "DIVIDE([Sales], [Target])", format: "0.00%" },
  { name: "Avg Ship Days", expression: "AVERAGE(Orders[ship_days])" },
  { name: "Sales per sqft", expression: "DIVIDE([Sales], SUM(Store[sqft]))" },
  { name: "Sales by Ship Date", expression: "CALCULATE([Sales], USERELATIONSHIP(Orders[ship_date], 'Date'[Date]))" },
  { name: "Sales YTD", expression: "TOTALYTD([Sales (excl. cancelled)], 'Date'[Date])" },
  { name: "Sales QTD", expression: "TOTALQTD([Sales (excl. cancelled)], 'Date'[Date])" },
  { name: "Sales MTD", expression: "TOTALMTD([Sales (excl. cancelled)], 'Date'[Date])" },
  { name: "Sales FYTD", expression: 'TOTALYTD([Sales (excl. cancelled)], \'Date\'[Date], "3-31")' },
  { name: "Sales PY", expression: "CALCULATE([Sales (excl. cancelled)], SAMEPERIODLASTYEAR('Date'[Date]))" },
  { name: "Sales PM", expression: "CALCULATE([Sales (excl. cancelled)], PREVIOUSMONTH('Date'[Date]))" },
  { name: "Sales PQ", expression: "CALCULATE([Sales (excl. cancelled)], PREVIOUSQUARTER('Date'[Date]))" },
];

/** The definition of the GlobalMart Mini model. With a `dateTable` that table is the Date table; without, the Date table is made with DAX's CALENDAR and the calculated columns above. */
export async function miniDefinition(engine: EngineHandle, t: Readers, options: { dateTable?: ModelTable } = {}): Promise<ModelDefinition> {
  const customers = await cleanCustomers(engine, t);
  const products = await frameOf(engine, t.products);
  const stores = await frameOf(engine, t.stores);
  const returns = await frameOf(engine, t.returns);
  const employees = await frameOf(engine, t.employees);
  const orders = await frameOf(engine, t.orders);
  const security = await frameOf(engine, t.security);
  const targets = (await runOnFrame(await frameOf(engine, t.targets), [step("melt", { idColumns: ["region"], valueColumns: [], varName: "quarter", valueName: "target" })])).df;
  const generated = options.dateTable;

  return {
    name: "GlobalMart Model",
    dateTable: { table: "Date", column: "Date" },
    tables: [
      tableFromFrame("Customer", customers, { keys: ["cust_id"] }),
      tableFromFrame("Product", products, { keys: ["prod_id"] }),
      tableFromFrame("Store", stores, { keys: ["store_id"] }),
      tableFromFrame("Orders", orders),
      tableFromFrame("Returns", returns),
      tableFromFrame("Employee", employees, { keys: ["emp_id"] }),
      tableFromFrame("Targets", targets),
      tableFromFrame("Security", security),
      ...(generated ? [generated] : []),
    ],
    calculatedTables: [
      ...(generated ? [] : [{ name: "Date", expression: "CALENDAR(DATE(2018, 1, 1), DATE(2026, 12, 31))" }]),
      { name: "Region", expression: "DISTINCT(Customer[region])" },
      { name: "Quarters", expression: "DISTINCT('Date'[Year-Quarter])" },
    ],
    calculatedColumns: [
      ...(generated ? [] : DATE_COLUMNS),
      { table: "Orders", name: "ship_days", expression: "DATEDIFF(Orders[order_date], Orders[ship_date], DAY)" },
      { table: "Orders", name: "Profit Line", expression: "Orders[qty] * Orders[unit_price] * (1 - Orders[discount]) - Orders[qty] * RELATED(Product[unit_cost])" },
      { table: "Employee", name: "Path", expression: "PATH(Employee[emp_id], Employee[manager_id])" },
    ],
    relationships: [
      { id: "orders-customer", many: { table: "Orders", column: "cust_id" }, one: { table: "Customer", column: "cust_id" } },
      { id: "orders-product", many: { table: "Orders", column: "prod_id" }, one: { table: "Product", column: "prod_id" } },
      { id: "orders-store", many: { table: "Orders", column: "store_id" }, one: { table: "Store", column: "store_id" } },
      { id: "orders-date", many: { table: "Orders", column: "order_date" }, one: { table: "Date", column: "Date" } },
      { id: "orders-shipdate", many: { table: "Orders", column: "ship_date" }, one: { table: "Date", column: "Date" }, active: false },
      { id: "returns-orders", many: { table: "Returns", column: "order_id" }, one: { table: "Orders", column: "order_id" } },
      { id: "customer-region", many: { table: "Customer", column: "region" }, one: { table: "Region", column: "region" } },
      { id: "targets-region", many: { table: "Targets", column: "region" }, one: { table: "Region", column: "region" } },
      { id: "targets-quarter", many: { table: "Targets", column: "quarter" }, one: { table: "Quarters", column: "Year-Quarter" } },
      { id: "date-quarter", many: { table: "Date", column: "Year-Quarter" }, one: { table: "Quarters", column: "Year-Quarter" } },
    ],
    measures: MEASURES,
  };
}

/** The model of GlobalMart Mini, today being 2024-06-30. `extra` adds to or replaces parts of the definition (more measures, roles, calculation groups). */
export async function miniModel(engine: EngineHandle, t: Readers, extra: Partial<ModelDefinition> = {}, options: { user?: string; dateTable?: ModelTable } = {}): Promise<SemanticModel> {
  const def = { ...(await miniDefinition(engine, t, { dateTable: options.dateTable })), ...extra };
  return new SemanticModel(def, { today: 45473, user: options.user });
}
