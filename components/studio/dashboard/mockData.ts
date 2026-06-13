import type { DataRow, Field } from "./types";

export const dimensions: Field[] = [
  { name: "Category", type: "dimension", id: "category" },
  { name: "Sub-Category", type: "dimension", id: "subCategory" },
  { name: "Region", type: "dimension", id: "region" },
  { name: "Segment", type: "dimension", id: "segment" },
  { name: "Ship Mode", type: "dimension", id: "shipMode" },
  { name: "State", type: "dimension", id: "state" },
  { name: "City", type: "dimension", id: "city" },
];

export const measures: Field[] = [
  { name: "Sales", type: "measure", id: "sales" },
  { name: "Profit", type: "measure", id: "profit" },
  { name: "Discount", type: "measure", id: "discount" },
  { name: "Quantity", type: "measure", id: "quantity" },
  { name: "Shipping Cost", type: "measure", id: "shippingCost" },
];

export const rawData: DataRow[] = [
  { orderDate: "2024-01-15", region: "East", category: "Furniture", subCategory: "Chairs", shipMode: "Standard", segment: "Consumer", state: "New York", city: "New York City", sales: 261960, profit: 41960, discount: 0.2, quantity: 7, shippingCost: 26.5 },
  { orderDate: "2024-02-10", region: "West", category: "Furniture", subCategory: "Tables", shipMode: "Second Class", segment: "Corporate", state: "California", city: "Los Angeles", sales: 195450, profit: -8550, discount: 0.45, quantity: 5, shippingCost: 35.2 },
  { orderDate: "2024-03-22", region: "Central", category: "Furniture", subCategory: "Bookcases", shipMode: "First Class", segment: "Home Office", state: "Texas", city: "Houston", sales: 148300, profit: -12300, discount: 0.3, quantity: 3, shippingCost: 42.1 },
  { orderDate: "2024-01-08", region: "South", category: "Furniture", subCategory: "Furnishings", shipMode: "Same Day", segment: "Consumer", state: "Florida", city: "Miami", sales: 136289, profit: -2659, discount: 0.15, quantity: 12, shippingCost: 18.3 },
  { orderDate: "2024-04-15", region: "East", category: "Office Supplies", subCategory: "Paper", shipMode: "Standard", segment: "Consumer", state: "New York", city: "Buffalo", sales: 78500, profit: 34500, discount: 0.0, quantity: 50, shippingCost: 5.2 },
  { orderDate: "2024-05-20", region: "West", category: "Office Supplies", subCategory: "Binders", shipMode: "Second Class", segment: "Corporate", state: "Washington", city: "Seattle", sales: 125600, profit: 28600, discount: 0.1, quantity: 30, shippingCost: 8.7 },
  { orderDate: "2024-06-11", region: "Central", category: "Office Supplies", subCategory: "Storage", shipMode: "First Class", segment: "Home Office", state: "Illinois", city: "Chicago", sales: 210450, profit: 32450, discount: 0.05, quantity: 15, shippingCost: 14.3 },
  { orderDate: "2024-02-28", region: "South", category: "Office Supplies", subCategory: "Labels", shipMode: "Standard", segment: "Consumer", state: "Georgia", city: "Atlanta", sales: 54200, profit: 12200, discount: 0.0, quantity: 40, shippingCost: 3.9 },
  { orderDate: "2024-03-05", region: "East", category: "Office Supplies", subCategory: "Art", shipMode: "Same Day", segment: "Corporate", state: "Pennsylvania", city: "Philadelphia", sales: 92300, profit: 18300, discount: 0.1, quantity: 22, shippingCost: 9.1 },
  { orderDate: "2024-07-19", region: "West", category: "Office Supplies", subCategory: "Envelopes", shipMode: "Standard", segment: "Home Office", state: "Oregon", city: "Portland", sales: 157997, profit: -3997, discount: 0.35, quantity: 18, shippingCost: 6.5 },
  { orderDate: "2024-01-25", region: "East", category: "Technology", subCategory: "Phones", shipMode: "First Class", segment: "Consumer", state: "Massachusetts", city: "Boston", sales: 285400, profit: 68400, discount: 0.05, quantity: 8, shippingCost: 22.0 },
  { orderDate: "2024-04-30", region: "West", category: "Technology", subCategory: "Accessories", shipMode: "Standard", segment: "Corporate", state: "California", city: "San Francisco", sales: 145200, profit: 42200, discount: 0.0, quantity: 25, shippingCost: 7.8 },
  { orderDate: "2024-06-15", region: "Central", category: "Technology", subCategory: "Copiers", shipMode: "Same Day", segment: "Home Office", state: "Ohio", city: "Columbus", sales: 198700, profit: 28700, discount: 0.1, quantity: 2, shippingCost: 55.3 },
  { orderDate: "2024-08-02", region: "South", category: "Technology", subCategory: "Machines", shipMode: "Second Class", segment: "Consumer", state: "North Carolina", city: "Charlotte", sales: 124300, profit: -5700, discount: 0.4, quantity: 3, shippingCost: 48.2 },
  { orderDate: "2024-05-10", region: "East", category: "Technology", subCategory: "Phones", shipMode: "Standard", segment: "Corporate", state: "New Jersey", city: "Newark", sales: 82554, profit: 11554, discount: 0.15, quantity: 4, shippingCost: 15.6 },
];

export function aggregateData(
  data: DataRow[],
  groupByField: string,
  measureFields: string[]
): Record<string, unknown>[] {
  const groups: Record<string, Record<string, number>> = {};

  for (const row of data) {
    const key = String((row as unknown as Record<string, unknown>)[groupByField] ?? "Unknown");
    if (!groups[key]) {
      groups[key] = {};
      for (const m of measureFields) groups[key][m] = 0;
    }
    for (const m of measureFields) {
      groups[key][m] += Number((row as unknown as Record<string, number>)[m]) || 0;
    }
  }

  return Object.entries(groups).map(([name, vals]) => ({ name, ...vals }));
}

export function filterData(data: DataRow[], filters: { segments: Record<string, boolean>; regions: Record<string, boolean> }): DataRow[] {
  return data.filter(row => {
    if (filters.segments[row.segment] === false) return false;
    if (filters.regions[row.region] === false) return false;
    return true;
  });
}

export const formatValue = (val: number) => {
  if (Math.abs(val) >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (Math.abs(val) >= 1_000) return `${(val / 1_000).toFixed(0)}K`;
  return String(Math.round(val));
};
