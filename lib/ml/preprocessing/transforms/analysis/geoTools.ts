// Geo Calculate: the point and shape calculations of Tableau (MAKEPOINT, DISTANCE, BUFFER, AREA), KNIME's Geospatial nodes and Alteryx's Spatial tools, as one Transform step: give a city a place on the map, make a point, measure the
// distance and bearing between two places, draw a circle of a given radius, name the geohash or hexagon a point falls in, project to Web Mercator, and measure the area, perimeter and centre of a polygon.

import type { CellValue, Column, ColumnType, DataFrame, Transform, TransformResult } from "../../types";
import { registerTransform } from "../../registry";
import { area, bearing, buffer, centroid, fromWebMercator, geohash, haversine, hexBin, parseGeometry, perimeter, toWebMercator, toWkt } from "../../../../geo/geometry";
import { geocode, reverseGeocode } from "../../../../geo/gazetteer";

type Params = Record<string, unknown>;

const OPERATIONS = ["geocode", "reverse-geocode", "distance", "bearing", "point", "buffer", "geohash", "hexbin", "mercator", "measure"] as const;
type Operation = (typeof OPERATIONS)[number];

const text = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : v === undefined || v === null ? fallback : String(v));
const numberOr = (v: unknown, fallback: number): number => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : fallback);
const optionalNumber = (v: unknown): number | null => (v === undefined || v === null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const first = (v: unknown): string => (Array.isArray(v) ? text(v[0]) : text(v));

function find(df: DataFrame, name: string, what: string): Column {
  const c = df.columns.find((x) => x.name === name);
  if (!c) throw new Error(name === "" ? `Pick the ${what} column.` : `There is no column "${name}".`);
  return c;
}

const num = (v: CellValue): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};

const UNIT: Record<string, { factor: number; label: string }> = { km: { factor: 1000, label: "km" }, mi: { factor: 1609.344, label: "mi" }, m: { factor: 1, label: "m" }, nmi: { factor: 1852, label: "nmi" } };

function put(df: DataFrame, additions: { name: string; type: ColumnType; values: CellValue[] }[]): DataFrame {
  const names = new Set(additions.map((a) => a.name));
  return { ...df, columns: [...df.columns.filter((c) => !names.has(c.name)), ...additions] };
}

const geoCalculate: Transform<Params, Record<string, never>> = {
  id: "geo-calculate",
  name: "Geo Calculate",
  category: "featureEngineering",
  priority: 8,
  description: "Give cities a place on the map, make points, measure distance and bearing between places, draw circles, find the geohash or hexagon of a point, project to Web Mercator, and measure the area, perimeter and centre of a polygon.",
  workerRequired: false,
  trainingOnly: false,
  paramsSchema: {
    properties: {
      operation: {
        type: "select",
        label: "Calculate",
        enum: [...OPERATIONS],
        default: "distance",
        options: [
          { value: "geocode", label: "Coordinates of a city", hint: "From the city (and country, and state) in the built-in gazetteer" },
          { value: "reverse-geocode", label: "The city nearest a point" },
          { value: "distance", label: "Distance between two places", hint: "Along the surface of the Earth (great circle)" },
          { value: "bearing", label: "Direction from one place to another" },
          { value: "point", label: "A point from latitude and longitude (WKT)" },
          { value: "buffer", label: "A circle around a point (WKT polygon)" },
          { value: "geohash", label: "Geohash of a point" },
          { value: "hexbin", label: "The hexagon a point falls in" },
          { value: "mercator", label: "Project to or from Web Mercator (EPSG:3857)" },
          { value: "measure", label: "Area, perimeter and centre of a polygon" },
        ],
      },
      cityColumn: { type: "string", label: "City column", default: "", visibleWhen: { field: "operation", in: ["geocode"] } },
      countryColumn: { type: "string", label: "Country column (optional; tells Paris, France from Paris, Texas)", default: "", visibleWhen: { field: "operation", in: ["geocode"] } },
      regionColumn: { type: "string", label: "State or province column (optional)", default: "", visibleWhen: { field: "operation", in: ["geocode"] } },
      latColumn: { type: "string", label: "Latitude column", default: "", visibleWhen: { field: "operation", in: ["reverse-geocode", "distance", "bearing", "point", "buffer", "geohash", "hexbin", "mercator"] } },
      lonColumn: { type: "string", label: "Longitude column", default: "", visibleWhen: { field: "operation", in: ["reverse-geocode", "distance", "bearing", "point", "buffer", "geohash", "hexbin", "mercator"] } },
      lat2Column: { type: "string", label: "Second latitude column (or give a fixed place below)", default: "", visibleWhen: { field: "operation", in: ["distance", "bearing"] } },
      lon2Column: { type: "string", label: "Second longitude column", default: "", visibleWhen: { field: "operation", in: ["distance", "bearing"] } },
      fixedLat: { type: "number", label: "Or a fixed latitude", visibleWhen: { field: "operation", in: ["distance", "bearing"] } },
      fixedLon: { type: "number", label: "Or a fixed longitude", visibleWhen: { field: "operation", in: ["distance", "bearing"] } },
      unit: { type: "select", label: "Unit", enum: ["km", "mi", "m", "nmi"], default: "km", options: [{ value: "km", label: "Kilometres" }, { value: "mi", label: "Miles" }, { value: "m", label: "Metres" }, { value: "nmi", label: "Nautical miles" }], visibleWhen: { field: "operation", in: ["distance", "buffer", "hexbin"] } },
      radius: { type: "number", label: "Radius (in the unit)", default: 10, minimum: 0, visibleWhen: { field: "operation", in: ["buffer"] } },
      length: { type: "number", label: "Geohash length (1 to 12 characters)", default: 7, minimum: 1, maximum: 12, visibleWhen: { field: "operation", in: ["geohash"] } },
      size: { type: "number", label: "Hexagon size, centre to corner (in the unit)", default: 10, minimum: 0, visibleWhen: { field: "operation", in: ["hexbin"] } },
      direction: { type: "select", label: "Direction", enum: ["forward", "inverse"], default: "forward", options: [{ value: "forward", label: "Latitude and longitude → x and y (metres)" }, { value: "inverse", label: "x and y (metres) → latitude and longitude" }], visibleWhen: { field: "operation", in: ["mercator"] } },
      geometryColumn: { type: "string", label: "Column with the shape (written as WKT, or as a map shape)", default: "", visibleWhen: { field: "operation", in: ["measure"] } },
      outputName: { type: "string", label: "Name of the new column (a prefix where there are several)", default: "", allowNewColumn: true },
    },
    required: ["operation"],
  },
  validateParams: (p) => {
    const op = text(p.operation, "distance") as Operation;
    if (!OPERATIONS.includes(op)) return "Pick what to calculate.";
    if (op === "geocode" && !text(p.cityColumn) && !text(p.countryColumn)) return "Pick the city or the country column.";
    if (["reverse-geocode", "distance", "bearing", "point", "buffer", "geohash", "hexbin", "mercator"].includes(op) && (!text(p.latColumn) || !text(p.lonColumn))) return "Pick the latitude and longitude columns.";
    if ((op === "distance" || op === "bearing") && !((text(p.lat2Column) && text(p.lon2Column)) || (optionalNumber(p.fixedLat) !== null && optionalNumber(p.fixedLon) !== null))) return "Pick the second place: two columns, or a fixed latitude and longitude.";
    if (op === "measure" && !text(p.geometryColumn)) return "Pick the column with the shapes.";
    return null;
  },
  fit: () => ({}),
  transform(df, p): TransformResult {
    const op = text(p.operation, "distance") as Operation;
    const name = text(p.outputName);
    const unit = UNIT[text(p.unit, "km")] ?? UNIT.km;
    const diagnostics: string[] = [];
    const n = df.rowCount;
    const col = (key: string, what: string): Column => find(df, text(p[key]), what);

    if (op === "geocode") {
      const city = text(p.cityColumn) ? find(df, text(p.cityColumn), "city") : null;
      const country = text(p.countryColumn) ? find(df, text(p.countryColumn), "country") : null;
      const region = text(p.regionColumn) ? find(df, text(p.regionColumn), "state") : null;
      const prefix = name || "geo";
      const lat: (number | null)[] = [];
      const lon: (number | null)[] = [];
      const level: string[] = [];
      let missed = 0;
      let ambiguous = 0;
      for (let i = 0; i < n; i++) {
        const r = geocode({ city: city ? text(city.values[i]) : undefined, country: country ? text(country.values[i]) : undefined, region: region ? text(region.values[i]) : undefined });
        lat.push(r?.lat ?? null);
        lon.push(r?.lon ?? null);
        level.push(r ? r.level : "none");
        if (!r) missed++;
        else if (r.level === "ambiguous") ambiguous++;
      }
      if (missed > 0) diagnostics.push(`${missed} row${missed === 1 ? "" : "s"} not found in the gazetteer`);
      if (ambiguous > 0) diagnostics.push(`${ambiguous} row${ambiguous === 1 ? "" : "s"} share a name with another place and nothing told them apart: the largest was taken (add the country or state)`);
      return { df: put(df, [{ name: `${prefix}_lat`, type: "float64", values: lat }, { name: `${prefix}_lon`, type: "float64", values: lon }, { name: `${prefix}_match`, type: "string", values: level }]), diagnostics };
    }

    if (op === "measure") {
      const g = col("geometryColumn", "shape");
      const prefix = name || "geometry";
      const areaKm: (number | null)[] = [];
      const perimKm: (number | null)[] = [];
      const clat: (number | null)[] = [];
      const clon: (number | null)[] = [];
      let unreadable = 0;
      for (let i = 0; i < n; i++) {
        const shape = parseGeometry(g.values[i]);
        if (!shape) {
          if (g.values[i] !== null && g.values[i] !== undefined && g.values[i] !== "") unreadable++;
          areaKm.push(null);
          perimKm.push(null);
          clat.push(null);
          clon.push(null);
          continue;
        }
        const c = centroid(shape);
        areaKm.push(area(shape) / 1e6);
        perimKm.push(perimeter(shape) / 1000);
        clat.push(c ? c[1] : null);
        clon.push(c ? c[0] : null);
      }
      if (unreadable > 0) diagnostics.push(`${unreadable} shape${unreadable === 1 ? "" : "s"} could not be read (write them as WKT or GeoJSON)`);
      return { df: put(df, [{ name: `${prefix}_area_km2`, type: "float64", values: areaKm }, { name: `${prefix}_perimeter_km`, type: "float64", values: perimKm }, { name: `${prefix}_centroid_lat`, type: "float64", values: clat }, { name: `${prefix}_centroid_lon`, type: "float64", values: clon }]), diagnostics };
    }

    const lat = col("latColumn", "latitude");
    const lon = col("lonColumn", "longitude");
    const at = (i: number): [number, number] | null => {
      const la = num(lat.values[i]);
      const lo = num(lon.values[i]);
      return la === null || lo === null || la < -90 || la > 90 || lo < -180 || lo > 180 ? null : [lo, la];
    };

    if (op === "distance" || op === "bearing") {
      const fixedLat = optionalNumber(p.fixedLat);
      const fixedLon = optionalNumber(p.fixedLon);
      const lat2 = text(p.lat2Column) ? col("lat2Column", "second latitude") : null;
      const lon2 = text(p.lon2Column) ? col("lon2Column", "second longitude") : null;
      const values: (number | null)[] = [];
      for (let i = 0; i < n; i++) {
        const a = at(i);
        const b: [number, number] | null = lat2 && lon2 ? ((): [number, number] | null => { const la = num(lat2.values[i]); const lo = num(lon2.values[i]); return la === null || lo === null ? null : [lo, la]; })() : fixedLat !== null && fixedLon !== null ? [fixedLon, fixedLat] : null;
        values.push(!a || !b ? null : op === "distance" ? haversine(a[0], a[1], b[0], b[1]) / unit.factor : bearing(a[0], a[1], b[0], b[1]));
      }
      const outName = name || (op === "distance" ? `distance_${unit.label}` : "bearing");
      return { df: put(df, [{ name: outName, type: "float64", values }]), diagnostics: [`${values.filter((v) => v === null).length} of ${n} rows have no usable place`] };
    }

    if (op === "reverse-geocode") {
      const prefix = name || "nearest";
      const place: (string | null)[] = [];
      const country: (string | null)[] = [];
      const km: (number | null)[] = [];
      for (let i = 0; i < n; i++) {
        const a = at(i);
        const hit = a ? reverseGeocode(a[0], a[1], numberOr(p.radius, 50)) : null;
        place.push(hit?.place.name ?? null);
        country.push(hit?.place.country ?? null);
        km.push(hit ? Math.round(hit.distanceKm * 1000) / 1000 : null);
      }
      return { df: put(df, [{ name: `${prefix}_city`, type: "string", values: place }, { name: `${prefix}_country`, type: "string", values: country }, { name: `${prefix}_km`, type: "float64", values: km }]), diagnostics };
    }

    if (op === "point" || op === "buffer") {
      const radiusM = numberOr(p.radius, 10) * unit.factor;
      const values: (string | null)[] = [];
      for (let i = 0; i < n; i++) {
        const a = at(i);
        values.push(!a ? null : op === "point" ? toWkt({ type: "Point", coordinates: a }) : toWkt(buffer(a[0], a[1], radiusM)));
      }
      return { df: put(df, [{ name: name || (op === "point" ? "point" : "buffer"), type: "string", values }]), diagnostics };
    }

    if (op === "geohash") {
      const length = Math.max(1, Math.min(12, Math.trunc(numberOr(p.length, 7))));
      return { df: put(df, [{ name: name || "geohash", type: "string", values: Array.from({ length: n }, (_, i) => { const a = at(i); return a ? geohash(a[0], a[1], length) : null; }) }]), diagnostics };
    }

    if (op === "hexbin") {
      const sizeM = Math.max(1, numberOr(p.size, 10) * unit.factor);
      const prefix = name || "hex";
      const q: (number | null)[] = [];
      const r: (number | null)[] = [];
      const clat: (number | null)[] = [];
      const clon: (number | null)[] = [];
      for (let i = 0; i < n; i++) {
        const a = at(i);
        const h = a ? hexBin(a[0], a[1], sizeM) : null;
        q.push(h ? h.q : null);
        r.push(h ? h.r : null);
        clat.push(h ? h.lat : null);
        clon.push(h ? h.lon : null);
      }
      return { df: put(df, [{ name: `${prefix}_q`, type: "int64", values: q }, { name: `${prefix}_r`, type: "int64", values: r }, { name: `${prefix}_lat`, type: "float64", values: clat }, { name: `${prefix}_lon`, type: "float64", values: clon }]), diagnostics };
    }

    // mercator
    const prefix = name || (text(p.direction, "forward") === "forward" ? "mercator" : "wgs84");
    const out1: (number | null)[] = [];
    const out2: (number | null)[] = [];
    for (let i = 0; i < n; i++) {
      if (text(p.direction, "forward") === "forward") {
        const a = at(i);
        const m = a ? toWebMercator(a[0], a[1]) : null;
        out1.push(m ? m[0] : null);
        out2.push(m ? m[1] : null);
      } else {
        const x = num(lon.values[i]);
        const y = num(lat.values[i]);
        const g = x === null || y === null ? null : fromWebMercator(x, y);
        out1.push(g ? g[1] : null);
        out2.push(g ? g[0] : null);
      }
    }
    return text(p.direction, "forward") === "forward"
      ? { df: put(df, [{ name: `${prefix}_x`, type: "float64", values: out1 }, { name: `${prefix}_y`, type: "float64", values: out2 }]), diagnostics }
      : { df: put(df, [{ name: `${prefix}_lat`, type: "float64", values: out1 }, { name: `${prefix}_lon`, type: "float64", values: out2 }]), diagnostics: [...diagnostics, "The longitude column held x and the latitude column held y (metres)"] };
  },
  fitTransform(df, params) {
    return { result: this.transform(df, params, {}), state: {} };
  },
};

registerTransform(geoCalculate);
void first;
export { geoCalculate };
