// What a spreadsheet's cells look like, not only what they hold: the fill colour, the font colour and whether the text is bold or italic, read from the workbook's own styles (xl/styles.xml and the theme) and the style
// each cell points at. People colour cells to say something (red for late, green for done, yellow for check); this keeps what the colour said, as columns beside the values, where it can be filtered, counted and joined.
import { strFromU8, unzipSync } from "fflate";
import { XMLParser } from "fast-xml-parser";

export interface CellFormat {
  /** "#RRGGBB" of the fill, or null for none. */
  fill: string | null;
  /** "#RRGGBB" of the font, or null for the default (automatic, black). */
  fontColor: string | null;
  bold: boolean;
  italic: boolean;
}

const INDEXED = [
  "000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF", "000000", "FFFFFF", "FF0000", "00FF00", "0000FF", "FFFF00", "FF00FF", "00FFFF", "800000", "008000", "000080", "808000", "800080", "008080", "C0C0C0",
  "808080", "9999FF", "993366", "FFFFCC", "CCFFFF", "660066", "FF8080", "0066CC", "CCCCFF", "000080", "FF00FF", "FFFF00", "00FFFF", "800080", "800000", "008080", "0000FF", "00CCFF", "CCFFFF", "CCFFCC", "FFFF99", "99CCFF", "FF99CC",
  "CC99FF", "FFCC99", "3366FF", "33CCCC", "99CC00", "FFCC00", "FF9900", "FF6600", "666699", "969696", "003366", "339966", "003300", "333300", "993300", "993366", "333399", "333333",
];

// the order Excel counts theme colours in: light 1 and dark 1 swap places against the theme file's own order
const THEME_SLOTS = ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"];

type Node = Record<string, unknown>;
const list = <T,>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const hex = (n: number): string => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0").toUpperCase();

/** A colour with a tint applied the way Excel does: lighter (positive) or darker (negative) in luminance. */
function tinted(rgb: string, tint: number): string {
  if (!tint) return rgb;
  const r = parseInt(rgb.slice(0, 2), 16) / 255;
  const g = parseInt(rgb.slice(2, 4), 16) / 255;
  const b = parseInt(rgb.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  let l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  const hue = (p: number, q: number, t0: number): number => {
    let t = t0;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  if (s === 0) return `${hex(l * 255)}${hex(l * 255)}${hex(l * 255)}`;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return `${hex(hue(p, q, h + 1 / 3) * 255)}${hex(hue(p, q, h) * 255)}${hex(hue(p, q, h - 1 / 3) * 255)}`;
}

/** Whether the workbook is a package (.xlsx, .xlsm) whose styles can be read this way. */
export const hasCellFormats = (bytes: Uint8Array): boolean => bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;

export interface SheetFormats {
  /** The format of the cell at (row, column), 0-based, or undefined for a cell with the default look. */
  at(row: number, column: number): CellFormat | undefined;
  /** Whether any cell has a look other than the default. */
  any: boolean;
}

const NONE: SheetFormats = { at: () => undefined, any: false };

/** The formats of the cells of one sheet. A workbook that is not a package, or a sheet without styles, gives none. */
export function readSheetFormats(bytes: Uint8Array, sheetName: string): SheetFormats {
  if (!hasCellFormats(bytes)) return NONE;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    return NONE;
  }
  const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", parseAttributeValue: false, removeNSPrefix: true });
  const read = (path: string): Node | null => (files[path] ? (xml.parse(strFromU8(files[path])) as Node) : null);

  // which file is the sheet
  const wb = read("xl/workbook.xml") as { workbook?: { sheets?: { sheet?: Node | Node[] } } } | null;
  const rels = read("xl/_rels/workbook.xml.rels") as { Relationships?: { Relationship?: Node | Node[] } } | null;
  const entry = list(wb?.workbook?.sheets?.sheet).find((s) => s["@_name"] === sheetName);
  const relId = entry ? (entry["@_id"] as string | undefined) : undefined;
  const target = list(rels?.Relationships?.Relationship).find((r) => r["@_Id"] === relId)?.["@_Target"] as string | undefined;
  if (!target) return NONE;
  const sheetPath = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\.\//, "")}`;
  const sheetXml = files[sheetPath] ? strFromU8(files[sheetPath]) : null;
  const styles = read("xl/styles.xml") as { styleSheet?: Node } | null;
  if (!sheetXml || !styles?.styleSheet) return NONE;

  // the theme's colours
  const theme = read("xl/theme/theme1.xml") as { theme?: { themeElements?: { clrScheme?: Node } } } | null;
  const scheme = theme?.theme?.themeElements?.clrScheme ?? {};
  const themeColor = (slot: number): string | null => {
    const node = scheme[THEME_SLOTS[slot]] as Node | undefined;
    if (!node) return null;
    const srgb = (node.srgbClr as Node | undefined)?.["@_val"] as string | undefined;
    const sys = (node.sysClr as Node | undefined)?.["@_lastClr"] as string | undefined;
    return (srgb ?? sys ?? null)?.toUpperCase() ?? null;
  };
  const colorOf = (c: Node | undefined): string | null => {
    if (!c) return null;
    if (c["@_auto"] === "1" || c["@_auto"] === "true") return null;
    const tint = c["@_tint"] !== undefined ? Number(c["@_tint"]) : 0;
    if (typeof c["@_rgb"] === "string") return `#${tinted((c["@_rgb"] as string).slice(-6).toUpperCase(), tint)}`;
    if (c["@_theme"] !== undefined) {
      const base = themeColor(Number(c["@_theme"]));
      return base ? `#${tinted(base, tint)}` : null;
    }
    if (c["@_indexed"] !== undefined) {
      const rgb = INDEXED[Number(c["@_indexed"])];
      return rgb ? `#${tinted(rgb, tint)}` : null;
    }
    return null;
  };

  const sheet = styles.styleSheet as { fonts?: { font?: Node | Node[] }; fills?: { fill?: Node | Node[] }; cellXfs?: { xf?: Node | Node[] } };
  const fonts = list(sheet.fonts?.font).map((f) => ({
    color: colorOf(f.color as Node | undefined),
    bold: f.b !== undefined && (f.b as Node)?.["@_val"] !== "0" && (f.b as Node)?.["@_val"] !== "false",
    italic: f.i !== undefined && (f.i as Node)?.["@_val"] !== "0" && (f.i as Node)?.["@_val"] !== "false",
  }));
  const fills = list(sheet.fills?.fill).map((f) => {
    const pattern = f.patternFill as Node | undefined;
    if (!pattern || pattern["@_patternType"] === undefined || pattern["@_patternType"] === "none" || pattern["@_patternType"] === "gray125") return null;
    // a solid fill shows its foreground colour
    return colorOf(pattern.fgColor as Node | undefined) ?? colorOf(pattern.bgColor as Node | undefined);
  });
  const xfs: CellFormat[] = list(sheet.cellXfs?.xf).map((xf) => {
    const font = fonts[Number(xf["@_fontId"] ?? 0)];
    return { fill: fills[Number(xf["@_fillId"] ?? 0)] ?? null, fontColor: font?.color ?? null, bold: !!font?.bold, italic: !!font?.italic };
  });

  // each cell's style index, from the sheet's own cells
  const byCell = new Map<string, CellFormat>();
  const columnIndex = (letters: string): number => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  for (const m of sheetXml.matchAll(/<(?:\w+:)?c\b([^>]*?)\/?>/g)) {
    const attrs = m[1];
    const ref = /\br="([A-Z]+)(\d+)"/.exec(attrs);
    const style = /\bs="(\d+)"/.exec(attrs);
    if (!ref || !style) continue;
    const format = xfs[Number(style[1])];
    if (!format || (!format.fill && !format.fontColor && !format.bold && !format.italic)) continue;
    byCell.set(`${Number(ref[2]) - 1},${columnIndex(ref[1])}`, format);
  }
  return { at: (row, column) => byCell.get(`${row},${column}`), any: byCell.size > 0 };
}

/** A hex colour as a name people use when it is close to one ("red", "light green"), for a column that says what the colour was. */
const NAMED: [string, [number, number, number]][] = [
  ["red", [255, 0, 0]], ["dark red", [192, 0, 0]], ["orange", [255, 165, 0]], ["yellow", [255, 255, 0]], ["green", [0, 176, 80]], ["light green", [198, 239, 206]], ["light red", [255, 199, 206]],
  ["light yellow", [255, 235, 156]], ["blue", [0, 112, 192]], ["light blue", [221, 235, 247]], ["purple", [112, 48, 160]], ["grey", [128, 128, 128]], ["light grey", [217, 217, 217]], ["black", [0, 0, 0]], ["white", [255, 255, 255]],
];

export function colorName(hexColor: string | null): string | null {
  if (!hexColor) return null;
  const rgb = [1, 3, 5].map((i) => parseInt(hexColor.slice(i, i + 2), 16));
  let best: string | null = null;
  let bestDistance = Infinity;
  for (const [name, c] of NAMED) {
    const d = (rgb[0] - c[0]) ** 2 + (rgb[1] - c[1]) ** 2 + (rgb[2] - c[2]) ** 2;
    if (d < bestDistance) {
      bestDistance = d;
      best = name;
    }
  }
  return bestDistance <= 40 * 40 * 3 ? best : null;
}
