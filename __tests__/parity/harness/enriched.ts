// `stg_orders_enriched`, the checkpoint of P04: orders ⟕ products ⟕ customers (de-duplicated) ⟕ stores ⟕ returns, with the derived columns of GOLD-02 and GOLD-21. It is built the way a person
// builds it in Transform: one step after another, the joins taking their second table from a dataset. This is the table most golden numbers (GOLD-02…GOLD-22) are read from.
import { frameOf } from "./engine";
import { runOnFrame, step } from "./recipe";
import type { EngineHandle } from "../../../lib/dataHub/engine/types";
import type { DataFrame, PipelineStep } from "../../../lib/ml/preprocessing/types";
import type { MiniTable } from "../fixtures/globalmartMini";

type Readers = Record<MiniTable, string>;

const derive = (outputName: string, formulaExpression: string): PipelineStep => step("derive-column", { outputName, formulaExpression });

/** A left join on one key, keeping the left table's key column. */
const leftJoin = (key: string): PipelineStep => step("join", { keyPairs: [{ left: key, right: key }], joinType: "left", columnConflictResolution: "prefer_left" });

export async function cleanCustomers(engine: EngineHandle, t: Readers): Promise<DataFrame> {
  const raw = await frameOf(engine, t.customers);
  return (
    await runOnFrame(raw, [
      step("deduplicate-rows", {}),
      step("trim-whitespace", { columns: ["name"] }),
      step("normalize-case", { columns: ["name"], to: "titlecase" }),
      step("normalize-case", { columns: ["email"], to: "lowercase" }),
      step("impute-constant", { columns: ["loyalty_tier"], fillValue: "Unknown" }),
    ])
  ).df;
}

export interface Enriched {
  df: DataFrame;
  customers: DataFrame;
  products: DataFrame;
  stores: DataFrame;
  returns: DataFrame;
}

/** The enriched order lines, the 12 rows of GOLD-02. */
export async function enrichedOrders(engine: EngineHandle, t: Readers): Promise<Enriched> {
  const orders = await frameOf(engine, t.orders);
  const customers = await cleanCustomers(engine, t);
  const products = await frameOf(engine, t.products);
  const stores = await frameOf(engine, t.stores);
  const returns = await frameOf(engine, t.returns);

  const jProducts = leftJoin("prod_id");
  const jCustomers = leftJoin("cust_id");
  const jStores = leftJoin("store_id");
  const jReturns = leftJoin("order_id");
  const keep = (columns: string[]) => (df: DataFrame): DataFrame => ({ rowCount: df.rowCount, columns: df.columns.filter((c) => columns.includes(c.name)) });

  const result = await runOnFrame(
    orders,
    [
      jProducts,
      jCustomers,
      jStores,
      jReturns,
      step("impute-constant", { columns: ["region", "segment"], fillValue: "Unknown" }),
      derive("gross", "[qty] * [unit_price]"),
      derive("sales", "ROUND([qty] * [unit_price] * (1 - [discount]), 2)"),
      derive("cost", "[qty] * [unit_cost]"),
      derive("profit", "[sales] - [cost]"),
      derive("margin", "DIVIDE([profit], [sales])"),
      derive("ship_days", 'DATEDIFF([order_date], [ship_date], "day")'),
      derive("month", 'TEXT([order_date], "yyyy-mm")'),
      derive("refund", "IFNULL([refund_amount], 0)"),
      derive("net_sales", "[sales] - [refund]"),
    ],
    {
      secondary: {
        [jProducts.id]: [keep(["prod_id", "product_name", "category", "sub_category", "unit_cost", "list_price"])(products)],
        [jCustomers.id]: [keep(["cust_id", "name", "segment", "region", "country"])(customers)],
        [jStores.id]: [keep(["store_id", "store_name", "sqft"])(stores)],
        [jReturns.id]: [keep(["order_id", "refund_amount"])(returns)],
      },
    },
  );
  return { df: result.df, customers, products, stores, returns };
}
