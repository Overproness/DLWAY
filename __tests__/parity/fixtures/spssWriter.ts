// An SPSS system file (.sav) written from the format's documentation (PSPP, "System File Format"), so the reader in lib/dataHub/parse/spss.ts is tested against a writer made separately: numeric and string variables
// (a string over 8 bytes takes continuation records), variable labels, value labels, user-missing values, a long variable name (extension record 13), dates (seconds since 1582-10-14), and the data raw or in bytecode compression.

export interface SavVariable {
  /** The name in the file, up to 8 characters; `longName` is stored in an extension record. */
  name: string;
  longName?: string;
  /** 0 for numeric, else the width of the text in bytes. */
  width: number;
  label?: string;
  /** "F8.2", "A12", "DATE11", "DATETIME22" — the print format. */
  format?: string;
  valueLabels?: [number | string, string][];
  /** Discrete user-missing values. */
  missing?: (number | string)[];
}

export interface SavOptions {
  compress?: boolean;
  fileLabel?: string;
  codePage?: number;
  bigEndian?: boolean;
}

const FORMAT_CODES: Record<string, number> = { F: 5, A: 1, DATE: 20, TIME: 21, DATETIME: 22, ADATE: 23, COMMA: 3, DOLLAR: 4 };

function formatCode(format: string | undefined, width: number): number {
  const m = /^([A-Z]+)(\d+)(?:\.(\d+))?$/.exec(format ?? (width === 0 ? "F8.2" : `A${width}`));
  if (!m) throw new Error(`Bad print format ${format}`);
  return (FORMAT_CODES[m[1]] << 16) | (Number(m[2]) << 8) | Number(m[3] ?? 0);
}

export const SPSS_EPOCH_OFFSET = 12219379200;
/** Seconds since 1582-10-14 for a UTC date, which is how SPSS stores a date. */
export const spssSeconds = (iso: string): number => Date.parse(iso) / 1000 + SPSS_EPOCH_OFFSET;

export function writeSav(variables: SavVariable[], rows: (number | string | null)[][], options: SavOptions = {}): Uint8Array {
  const little = !options.bigEndian;
  const parts: Uint8Array[] = [];
  const int32 = (n: number): Uint8Array => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, n, little);
    return b;
  };
  const float64 = (n: number): Uint8Array => {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setFloat64(0, n, little);
    return b;
  };
  const text = (s: string, width: number): Uint8Array => {
    const b = new Uint8Array(width).fill(0x20);
    b.set(new TextEncoder().encode(s).subarray(0, width));
    return b;
  };
  const push = (...chunks: Uint8Array[]): void => {
    parts.push(...chunks);
  };
  const slotsOf = (v: SavVariable): number => (v.width === 0 ? 1 : Math.ceil(v.width / 8));
  const caseSize = variables.reduce((n, v) => n + slotsOf(v), 0);

  // header
  push(new TextEncoder().encode("$FL2"), text("@(#) SPSS DATA FILE test writer", 60), int32(2), int32(caseSize), int32(options.compress ? 1 : 0), int32(0), int32(rows.length), float64(100), text("01 Jan 24", 9), text("12:00:00", 8), text(options.fileLabel ?? "", 64), new Uint8Array(3));

  // variable records, and the index of each variable's record for the value labels
  const recordIndex: number[] = [];
  let records = 0;
  for (const v of variables) {
    recordIndex.push(records + 1);
    const code = formatCode(v.format, v.width);
    const labelBytes = v.label ? new TextEncoder().encode(v.label) : null;
    push(int32(2), int32(v.width), int32(labelBytes ? 1 : 0), int32(v.missing && v.missing.length > 0 ? v.missing.length : 0), int32(code), int32(code), text(v.name.toUpperCase(), 8));
    if (labelBytes) {
      push(int32(labelBytes.length));
      const padded = new Uint8Array(Math.ceil(labelBytes.length / 4) * 4).fill(0x20);
      padded.set(labelBytes);
      push(padded);
    }
    for (const m of v.missing ?? []) push(typeof m === "number" ? float64(m) : text(m, 8));
    records++;
    for (let k = 1; k < slotsOf(v); k++) {
      push(int32(2), int32(-1), int32(0), int32(0), int32(0), int32(0), text("", 8));
      records++;
    }
  }

  // value labels
  variables.forEach((v, vi) => {
    if (!v.valueLabels || v.valueLabels.length === 0) return;
    push(int32(3), int32(v.valueLabels.length));
    for (const [value, label] of v.valueLabels) {
      const bytes = new TextEncoder().encode(label);
      push(typeof value === "number" ? float64(value) : text(value, 8), new Uint8Array([bytes.length]));
      const padded = new Uint8Array(Math.ceil((bytes.length + 1) / 8) * 8 - 1).fill(0x20);
      padded.set(bytes);
      push(padded);
    }
    push(int32(4), int32(1), int32(recordIndex[vi]));
  });

  // extension 3 (integer info: the code page) and 13 (long variable names)
  push(int32(7), int32(3), int32(4), int32(8), int32(1), int32(0), int32(0), int32(0), int32(1), int32(0), int32(2), int32(options.codePage ?? 65001));
  const longNames = variables.filter((v) => v.longName).map((v) => `${v.name.toUpperCase()}=${v.longName}`).join("\t");
  if (longNames) {
    const bytes = new TextEncoder().encode(longNames);
    push(int32(7), int32(13), int32(1), int32(bytes.length), bytes);
  }
  push(int32(999), int32(0));

  // data
  const slots: { bytes: Uint8Array; numeric: boolean; value: number }[] = [];
  const SYSMIS = -Number.MAX_VALUE;
  for (const row of rows) {
    variables.forEach((v, vi) => {
      const cell = row[vi];
      if (v.width === 0) {
        const value = cell === null || cell === undefined ? SYSMIS : Number(cell);
        slots.push({ bytes: float64(value), numeric: true, value });
      } else {
        const bytes = new TextEncoder().encode(String(cell ?? ""));
        const padded = new Uint8Array(slotsOf(v) * 8).fill(0x20);
        padded.set(bytes.subarray(0, v.width));
        for (let s = 0; s < slotsOf(v); s++) slots.push({ bytes: padded.slice(s * 8, s * 8 + 8), numeric: false, value: 0 });
      }
    });
  }
  if (!options.compress) push(...slots.map((s) => s.bytes));
  else {
    let codes: number[] = [];
    let literals: Uint8Array[] = [];
    const flush = (): void => {
      while (codes.length < 8) codes.push(0);
      push(new Uint8Array(codes), ...literals);
      codes = [];
      literals = [];
    };
    const add = (code: number, literal?: Uint8Array): void => {
      codes.push(code);
      if (literal) literals.push(literal);
      if (codes.length === 8) flush();
    };
    for (const slot of slots) {
      if (!slot.numeric) {
        if (slot.bytes.every((x) => x === 0x20)) add(254);
        else add(253, slot.bytes);
      } else if (slot.value === SYSMIS) add(255);
      else if (Number.isInteger(slot.value) && slot.value >= -99 && slot.value <= 151) add(slot.value + 100);
      else add(253, slot.bytes);
    }
    add(252);
    if (codes.length > 0) flush();
  }
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
