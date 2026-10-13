// A synthetic Telco-style churn table for the Transform / dashboard / model tests (plan P0): the same shape
// as the public Telco Customer Churn data the user tested with, generated from a seed so every run sees the
// same 7,043 rows. What it deliberately contains:
//   - Yes/No text columns (Partner, Churn) and a 0/1 number column (SeniorCitizen, ChurnBinary)
//   - a numeric column with blanks (TotalCharges is blank for the 11 customers whose tenure is 0)
//   - churn that falls with tenure, so churn-rate-by-tenure-bin has a real shape
//   - an identifier column (customerID) that must be countable but never summable
//   - a `split` column (train / val / test, 70 / 15 / 15)

import type { DataFrame } from "../../lib/ml/preprocessing/types";

export const CHURN_ROWS = 7043;
export const CHURN_BLANK_TOTALS = 11;

export interface ChurnRow {
  customerID: string;
  gender: "Female" | "Male";
  SeniorCitizen: 0 | 1;
  Partner: "Yes" | "No";
  tenure: number;
  Contract: "Month-to-month" | "One year" | "Two year";
  MonthlyCharges: number;
  /** null for the customers with tenure 0. */
  TotalCharges: number | null;
  Churn: "Yes" | "No";
  ChurnBinary: 0 | 1;
  split: "train" | "val" | "test";
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function churnRows(n = CHURN_ROWS, seed = 7): ChurnRow[] {
  const rand = mulberry32(seed);
  const rows: ChurnRow[] = [];
  const contracts = ["Month-to-month", "One year", "Two year"] as const;
  for (let i = 0; i < n; i++) {
    // Exactly CHURN_BLANK_TOTALS customers have tenure 0 (rows spread through the table).
    const newCustomer = n === CHURN_ROWS && i % 640 === 3 && i / 640 < CHURN_BLANK_TOTALS;
    const tenure = newCustomer ? 0 : 1 + Math.floor(rand() * 72);
    const contract = contracts[rand() < 0.55 ? 0 : rand() < 0.5 ? 1 : 2];
    const monthly = Math.round((18 + rand() * 100) * 100) / 100;
    // Churn is likelier early in the relationship and on month-to-month contracts.
    const pChurn = Math.min(0.9, (contract === "Month-to-month" ? 0.42 : 0.07) * (1.6 - tenure / 60));
    const churn = rand() < pChurn;
    const u = rand();
    rows.push({
      customerID: `${String(i).padStart(4, "0")}-${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + ((i * 7) % 26))}${String.fromCharCode(65 + ((i * 13) % 26))}`,
      gender: rand() < 0.5 ? "Female" : "Male",
      SeniorCitizen: rand() < 0.16 ? 1 : 0,
      Partner: rand() < 0.48 ? "Yes" : "No",
      tenure,
      Contract: contract,
      MonthlyCharges: monthly,
      TotalCharges: tenure === 0 ? null : Math.round(monthly * tenure * 100) / 100,
      Churn: churn ? "Yes" : "No",
      ChurnBinary: churn ? 1 : 0,
      split: u < 0.7 ? "train" : u < 0.85 ? "val" : "test",
    });
  }
  return rows;
}

export const CHURN_HEADERS = ["customerID", "gender", "SeniorCitizen", "Partner", "tenure", "Contract", "MonthlyCharges", "TotalCharges", "Churn", "ChurnBinary", "split"] as const;

export function churnDataFrame(rows: ChurnRow[] = churnRows()): DataFrame {
  const col = <K extends keyof ChurnRow>(name: K) => rows.map((r) => r[name] as string | number | null);
  return {
    rowCount: rows.length,
    columns: [
      { name: "customerID", type: "string", values: col("customerID") },
      { name: "gender", type: "string", values: col("gender") },
      { name: "SeniorCitizen", type: "int64", values: col("SeniorCitizen") },
      { name: "Partner", type: "string", values: col("Partner") },
      { name: "tenure", type: "int64", values: col("tenure") },
      { name: "Contract", type: "string", values: col("Contract") },
      { name: "MonthlyCharges", type: "float64", values: col("MonthlyCharges") },
      { name: "TotalCharges", type: "float64", values: col("TotalCharges") },
      { name: "Churn", type: "string", values: col("Churn") },
      { name: "ChurnBinary", type: "int64", values: col("ChurnBinary") },
      { name: "split", type: "string", values: col("split") },
    ],
  };
}

export function churnCsv(rows: ChurnRow[] = churnRows()): string {
  const lines: string[] = [CHURN_HEADERS.join(",")];
  for (const r of rows) lines.push(CHURN_HEADERS.map((h) => (r[h] === null ? "" : String(r[h]))).join(","));
  return lines.join("\n") + "\n";
}

/** The numbers the plan's acceptance tests compare against, worked out in plain code outside the app. */
export function churnReference(rows: ChurnRow[] = churnRows()) {
  const binSize = 6;
  const bins = new Map<number, { customers: number; churned: number }>();
  for (const r of rows) {
    const bin = Math.floor(r.tenure / binSize) * binSize;
    const cell = bins.get(bin) ?? { customers: 0, churned: 0 };
    cell.customers++;
    if (r.Churn === "Yes") cell.churned++;
    bins.set(bin, cell);
  }
  const churned = rows.filter((r) => r.Churn === "Yes").length;
  return {
    customers: rows.length,
    churned,
    churnRate: churned / rows.length,
    blankTotals: rows.filter((r) => r.TotalCharges === null).length,
    byTenureBin: [...bins.entries()].sort((a, b) => a[0] - b[0]).map(([start, c]) => ({ start, ...c, rate: c.churned / c.customers })),
  };
}
