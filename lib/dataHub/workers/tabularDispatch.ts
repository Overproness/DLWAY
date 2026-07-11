import { parseCSV, parseTSV, parseDelimited } from "../parse/csv";
import { parseJSONTable } from "../parse/json";
import { parseJSONL } from "../parse/jsonl";
import { parseXMLTable } from "../parse/xml";
import { parseRtf } from "../parse/rtf";
import { parseSrtTable, parseVttTable } from "../parse/subtitles";
import { parseMarkdown } from "../parse/markdown";
import { parseCoco, parseVocXml, parseYoloLabels, parseLabelMe } from "../parse/annotations";
import { parseGeoJSON } from "../parse/geojson";
import { parseTopoJSON } from "../parse/topojson";
import type { ParsedTableResult } from "./protocol";

/** Pure dispatch table — the worker entry is just a thin postMessage wrapper around this. */
export function dispatchTabularParse(
  formatId: string,
  text: string,
  options?: { delimiter?: string; recordPath?: string; fileName?: string },
): ParsedTableResult {
  const fileName = options?.fileName ?? formatId;
  if (formatId === "csv") return { kind: "tabular", ...parseCSV(text) };
  if (formatId === "tsv") return { kind: "tabular", ...parseTSV(text) };
  if (formatId === "psv") return { kind: "tabular", ...parseDelimited(text, options?.delimiter ?? "|") };
  if (formatId === "json") return { kind: "tabular", ...parseJSONTable(text) };
  if (formatId === "jsonl") return { kind: "tabular", ...parseJSONL(text) };
  if (formatId === "xml") return { kind: "tabular", ...parseXMLTable(text, options?.recordPath) };
  if (formatId === "rtf") return { kind: "tabular", ...parseRtf(text, fileName) };
  if (formatId === "srt") return { kind: "tabular", ...parseSrtTable(text, fileName) };
  if (formatId === "vtt") return { kind: "tabular", ...parseVttTable(text, fileName) };
  if (formatId === "markdown") return { kind: "tabular", ...parseMarkdown(text, fileName) };
  if (formatId === "coco") return { kind: "tabular", ...parseCoco(text) };
  if (formatId === "voc") return { kind: "tabular", ...parseVocXml(text, fileName) };
  if (formatId === "yolo") return { kind: "tabular", ...parseYoloLabels(text, fileName) };
  if (formatId === "labelme") return { kind: "tabular", ...parseLabelMe(text, fileName) };
  if (formatId === "geojson") return { kind: "tabular", ...parseGeoJSON(text) };
  if (formatId === "topojson") return { kind: "tabular", ...parseTopoJSON(text) };
  throw new Error(`Unsupported format for tabular worker: "${formatId}"`);
}
