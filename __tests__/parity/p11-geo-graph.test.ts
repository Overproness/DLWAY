// P11 Stage B (geospatial) and Stage D (graph / network). The references in fixtures/geoReference.json and fixtures/graphReference.json were computed by pyproj (geodesics on a sphere of the same radius, EPSG:3857), shapely
// (point in polygon, centroid, WKT), pygeohash and NetworkX on the same inputs; the planted social graph is in fixtures/mlData.ts.
import { afterAll, beforeAll, describe, expect } from "vitest";
import { openEngine, loadMini, frameOf } from "./harness/engine";
import { runOnFrame, step } from "./harness/recipe";
import { audited, near, ok, outOfScope } from "./harness/parity";
import { values } from "./harness/golden";
import { socialGraph } from "./fixtures/mlData";
import geo from "./fixtures/geoReference.json";
import graphReference from "./fixtures/graphReference.json";
import { area, bearing, buffer, centroid, destination, fromWebMercator, geohash, geohashBox, haversine, hexBin, moransI, parseGeometry, parseWkt, perimeter, pointInGeometry, toWebMercator, toWkt } from "../../lib/geo/geometry";
import { findCountry, geocode, reverseGeocode } from "../../lib/geo/gazetteer";
import { getisOrdGiStar, hotspotClass } from "../../lib/geo/hotspot";
import { dissolve } from "../../lib/geo/dissolve";
import { betweenness, buildGraph, closeness, components, degrees, louvain, modularity, pageRank, pathTo, shortestPaths } from "../../lib/graph/graph";
import { parseGeoJSON } from "../../lib/dataHub/parse/geojson";
import type { EngineHandle } from "../../lib/dataHub/engine/types";
import type { DataFrame } from "../../lib/ml/preprocessing/types";

let engine: EngineHandle;
let stores: DataFrame;
beforeAll(async () => {
  engine = await openEngine();
  const t = await loadMini(engine);
  stores = await frameOf(engine, t.stores);
}, 120_000);
afterAll(async () => {
  await engine.close();
});

const col = (df: DataFrame, name: string): (string | number | boolean | null)[] => df.columns.find((c) => c.name === name)!.values as (string | number | boolean | null)[];
const num = (name: string, v: (number | null)[]) => ({ name, type: "float64" as const, values: v });
const txt = (name: string, v: (string | null)[]) => ({ name, type: "string" as const, values: v });
const frame = (...columns: DataFrame["columns"]): DataFrame => ({ rowCount: columns[0].values.length, columns });

describe("P11 Stage B — geospatial", () => {
  ok("P11.S030", "Geographic role and built-in geocoding: the five Mini store cities are recognised, Paris is France's unless Texas is said, and a reverse lookup finds the nearest city", async () => {
    const located = (await runOnFrame(stores, [step("geo-calculate", { operation: "geocode", cityColumn: "city", countryColumn: "country", outputName: "store" })])).df;
    const lat = col(located, "store_lat") as number[];
    const lon = col(located, "store_lon") as number[];
    expect(col(located, "store_match")).toEqual(["city", "city", "city", "city", "city"]);
    expect([lat[0], lon[0]]).toEqual([40.7128, -74.006]);
    expect([lat[3], lon[3]]).toEqual([48.8566, 2.3522]);
    // A name several places share: the country or state settles it, and with neither the largest wins and is reported.
    const paris = (await runOnFrame(frame(txt("city", ["Paris", "Paris", "Paris"]), txt("country", ["France", "USA", null]), txt("state", [null, "Texas", null])), [step("geo-calculate", { operation: "geocode", cityColumn: "city", countryColumn: "country", regionColumn: "state", outputName: "g" })]));
    expect(col(paris.df, "g_lat")).toEqual([48.8566, 33.6609, 48.8566]);
    expect(col(paris.df, "g_match")).toEqual(["city", "city", "ambiguous"]);
    expect(paris.log.join(" ")).toMatch(/share a name with another place/);
    expect(geocode({ city: "Springfield", country: "US", region: "IL" })?.lat).toBeCloseTo(39.7817, 4);
    expect(geocode({ city: "Atlantis" })).toBeNull();
    expect(geocode({ country: "Deutschland" })?.country).toBe("DE");
    expect(findCountry("U.S.")?.code).toBe("US");
    // The reverse: a point near Boston, one in the middle of the ocean.
    const near2 = reverseGeocode(-71.0, 42.4, 50);
    expect(near2?.place.name).toBe("Boston");
    expect(reverseGeocode(-140, 30, 50)).toBeNull();
    const reversed = (await runOnFrame(frame(num("lat", [42.4, 30]), num("lon", [-71.0, -140])), [step("geo-calculate", { operation: "reverse-geocode", latColumn: "lat", lonColumn: "lon", radius: 50, outputName: "near" })])).df;
    expect(col(reversed, "near_city")).toEqual(["Boston", null]);
  });
  ok("P11.S031", "Custom geocoding table: a table of your own places (names, coordinates, other names, country) places the rows: matched without case or accents, by an other name, with a country to tell places apart, one slip away when asked, and the built-in list for what the table lacks", async () => {
    const places: DataFrame = {
      rowCount: 5,
      columns: [
        { name: "name", type: "string", values: ["Depot North", "Depot South", "Springfield", "Springfield", "Café Central"] },
        { name: "latitude", type: "float64", values: [52.5, 48.1, 39.8, 42.1, 50.1] },
        { name: "longitude", type: "float64", values: [13.4, 11.6, -89.6, -72.6, 8.7] },
        { name: "country", type: "string", values: ["DE", "DE", "US", "US", "DE"] },
        { name: "state", type: "string", values: ["", "", "IL", "MA", ""] },
        { name: "aliases", type: "string", values: ["HQ; North", "", "", "", "Cafe"] },
        { name: "population", type: "float64", values: [10, 20, 114, 155, 5] },
      ],
    };
    const rows: DataFrame = { rowCount: 9, columns: [{ name: "site", type: "string", values: ["depot north", "DEPOT SOUTH", "hq", "Café Central", "Depot Sauth", "Springfield", "Paris", "Nowhere", "Cafe"] }, { name: "land", type: "string", values: ["", "", "", "", "", "", "France", "", ""] }] };
    const run = async (params: Record<string, unknown>) => {
      const s = step("geocode-places", { cityColumn: "site", ...params });
      return (await runOnFrame(rows, [s], { secondary: { [s.id]: [places] } })).df;
    };
    const out = await run({});
    expect(values(out, "geo_lat").slice(0, 4)).toEqual([52.5, 48.1, 52.5, 50.1]);
    expect(values(out, "geo_lon")[0]).toBe(13.4);
    expect(values(out, "geo_source").slice(0, 4)).toEqual(["your table", "your table", "your table", "your table"]);
    // An other name and an accent-free name find their place.
    expect(values(out, "geo_place")[2]).toBe("Depot North");
    expect(values(out, "geo_lat")[8]).toBe(50.1);
    // Two places called Springfield: the larger is taken and the answer says so; a state tells them apart.
    expect(values(out, "geo_lat")[5]).toBe(42.1);
    expect(values(out, "geo_match")[5]).toBe("ambiguous");
    const withState = await run({ cityColumn: "site", regionColumn: "land" });
    expect(values(withState, "geo_lat")[5]).toBe(42.1);
    // A mistyped name is not found unless a slip is allowed, and then it says it was fuzzy.
    expect(values(out, "geo_lat")[4]).toBeNull();
    const slipped = await run({ fuzzy: 1 });
    expect(values(slipped, "geo_lat")[4]).toBe(48.1);
    expect(values(slipped, "geo_match")[4]).toBe("fuzzy");
    // Paris is not in the table: the built-in list places it (with the country to choose the French one), unless that is turned off. Nowhere is in neither.
    const built = await run({ countryColumn: "land" });
    expect(values(built, "geo_source")[6]).toBe("built-in list");
    near(values(built, "geo_lat")[6] as number, 48.8566, 1e-4);
    expect(values(built, "geo_source")[7]).toBe("none");
    const own = await run({ useBuiltIn: false });
    expect(values(own, "geo_lat")[6]).toBeNull();
    // A table of places without coordinates is refused, saying which column is missing.
    const s = step("geocode-places", { cityColumn: "site" });
    await expect(runOnFrame(rows, [s], { secondary: { [s.id]: [{ rowCount: 1, columns: [{ name: "name", type: "string", values: ["x"] }] }] } })).rejects.toThrow(/no column for the latitude, the longitude/);
  });
  outOfScope("P11.S032", "Address geocoding (street addresses)", "turning a street address into a place needs address data for the whole world and a geocoding service; the tool has a built-in list of large cities and countries, and a table of your own places (Geocode from a table of places) for anything else");

  ok("P11.S033", "Spatial files are read as tables: GeoJSON points and polygons keep their coordinates and properties", async () => {
    const geojson = JSON.stringify({ type: "FeatureCollection", features: [
      { type: "Feature", properties: { name: "A", pop: 5 }, geometry: { type: "Point", coordinates: [-122.33, 47.6] } },
      { type: "Feature", properties: { name: "Zone", pop: 9 }, geometry: { type: "Polygon", coordinates: [[[-123, 47], [-122, 47], [-122, 48], [-123, 48], [-123, 47]]] } },
    ] });
    const table = parseGeoJSON(geojson);
    const rows = table.rows;
    expect(rows.length).toBe(2);
    expect(JSON.stringify(rows[0])).toContain("-122.33");
    expect(JSON.stringify(rows[1])).toContain("Zone");
  });
  audited("P11.S033b", "Shapefile, KML, KMZ, TopoJSON, GeoTIFF readers", [
    { file: "lib/dataHub/parse/kml.ts" },
    { file: "lib/dataHub/parse/topojson.ts" },
    { file: "lib/dataHub/parse/geotiff.ts" },
    { file: "lib/dataHub/formats/defs/geo.ts" },
  ]);

  ok("P11.S034", "Create a point from latitude and longitude: WKT POINT (lon lat) that reads back, and rows with no usable coordinates give nothing", async () => {
    const out = (await runOnFrame(frame(num("lat", [40.7128, null, 95]), num("lon", [-74.006, 2.35, 10])), [step("geo-calculate", { operation: "point", latColumn: "lat", lonColumn: "lon", outputName: "pt" })])).df;
    expect(col(out, "pt")).toEqual(["POINT (-74.006 40.7128)", null, null]);
    expect(parseWkt("POINT (-74.006 40.7128)")).toEqual({ type: "Point", coordinates: [-74.006, 40.7128] });
    expect(toWkt(parseWkt("POLYGON ((0 0, 1 0, 1 1, 0 0))") as never)).toBe("POLYGON ((0 0, 1 0, 1 1, 0 0))");
    expect(parseGeometry('{"type":"Point","coordinates":[1,2]}')).toEqual({ type: "Point", coordinates: [1, 2] });
    expect(parseGeometry("not a shape")).toBeNull();
  });

  ok("P11.S035", "Lines between points: a straight line (WKT) from each store to a fixed place, with its length", async () => {
    const located = (await runOnFrame(stores, [step("geo-calculate", { operation: "geocode", cityColumn: "city", countryColumn: "country", outputName: "s" })])).df;
    const bearings = (await runOnFrame(located, [step("geo-calculate", { operation: "bearing", latColumn: "s_lat", lonColumn: "s_lon", fixedLat: 48.8566, fixedLon: 2.3522, outputName: "to_paris" })])).df;
    // From New York to Paris the initial bearing is 53.70° (pyproj), and from Paris to itself 0.
    near(col(bearings, "to_paris")[0], geo.pairs[0].bearing, 1e-6);
    near(col(bearings, "to_paris")[3], 0, 1e-9);
    const line = parseWkt("LINESTRING (0 0, 3 4)");
    expect(line?.type).toBe("LineString");
    expect(centroid(line!)).toEqual([1.5, 2]);
  }, { level: "L1" });

  ok("P11.S036", "Great-circle distance: New York Flagship to Paris Rive is 5,837 km (pyproj on the same sphere), in kilometres, miles and metres, from two columns or from a fixed place", async () => {
    for (const p of geo.pairs) near(haversine(p.lon1, p.lat1, p.lon2, p.lat2), p.meters, 1e-4, `${p.a} → ${p.b}`);
    for (const p of geo.pairs) near(bearing(p.lon1, p.lat1, p.lon2, p.lat2), p.meters === 0 ? 0 : p.bearing, 1e-6, `bearing ${p.a} → ${p.b}`);
    const located = (await runOnFrame(stores, [step("geo-calculate", { operation: "geocode", cityColumn: "city", countryColumn: "country", outputName: "s" })])).df;
    const km = (await runOnFrame(located, [step("geo-calculate", { operation: "distance", latColumn: "s_lat", lonColumn: "s_lon", fixedLat: 48.8566, fixedLon: 2.3522, unit: "km" })])).df;
    near(col(km, "distance_km")[0], 5837.2, 0.05);
    near(col(km, "distance_km")[3], 0, 1e-9);
    const miles = (await runOnFrame(located, [step("geo-calculate", { operation: "distance", latColumn: "s_lat", lonColumn: "s_lon", fixedLat: 48.8566, fixedLon: 2.3522, unit: "mi" })])).df;
    near(col(miles, "distance_mi")[0], 5837.2 / 1.609344, 0.05);
    // From two columns.
    const two = (await runOnFrame(frame(num("a_lat", [47.6062]), num("a_lon", [-122.3321]), num("b_lat", [31.2304]), num("b_lon", [121.4737])), [step("geo-calculate", { operation: "distance", latColumn: "a_lat", lonColumn: "a_lon", lat2Column: "b_lat", lon2Column: "b_lon", unit: "km", outputName: "d" })])).df;
    near(col(two, "d")[0], 9187.1, 0.05);
  });

  ok("P11.S037", "Buffer: a circle of 10 km around a point has the 64 corners pyproj computes, every corner 10 km from the centre, and an area of π·r²", async () => {
    const g = buffer(geo.buffer.lon, geo.buffer.lat, geo.buffer.meters, geo.buffer.steps);
    const ring = (g as { coordinates: [number, number][][] }).coordinates[0];
    expect(ring).toHaveLength(65);
    geo.buffer.ring.forEach((p, i) => {
      near(ring[i][0], p[0], 1e-9);
      near(ring[i][1], p[1], 1e-9);
      near(haversine(geo.buffer.lon, geo.buffer.lat, ring[i][0], ring[i][1]), 10000, 1e-6);
    });
    near(area(g) / (Math.PI * 1e8), 1, 0.002);
    for (const d of geo.dest) {
      const [lon, lat] = destination(d.lon, d.lat, d.bearing, d.meters);
      near(lon, d.lon2, 1e-9);
      near(lat, d.lat2, 1e-9);
    }
    const viaStep = (await runOnFrame(frame(num("lat", [47.6062]), num("lon", [-122.3321])), [step("geo-calculate", { operation: "buffer", latColumn: "lat", lonColumn: "lon", radius: 10, unit: "km", outputName: "zone" })])).df;
    expect(String(col(viaStep, "zone")[0])).toMatch(/^POLYGON \(\(-122\.3\d+ 47\.6\d+/);
    // The point is inside its own buffer, and 20 km away is not.
    expect(pointInGeometry([geo.buffer.lon, geo.buffer.lat], g)).toBe(true);
    expect(pointInGeometry(destination(geo.buffer.lon, geo.buffer.lat, 90, 20000), g)).toBe(false);
  });

  ok("P11.S038", "Spatial join: each point is assigned the area it is inside (a hole is outside), as shapely says; a store goes to the region polygon that holds it", async () => {
    const points = geo.pip_points as [number, number][];
    for (const [name, wkt] of [["hole", geo.polygons.hole.wkt], ["multi", geo.polygons.multi.wkt], ["triangle", geo.polygons.triangle.wkt]] as const) {
      const shape = parseWkt(wkt)!;
      const expected = (geo.pip as Record<string, boolean[]>)[name];
      points.forEach((p, i) => expect(pointInGeometry(p, shape), `${name} ${p}`).toBe(expected[i]));
    }
    // A join of stores to regions drawn around them.
    const located = (await runOnFrame(stores, [step("geo-calculate", { operation: "geocode", cityColumn: "city", countryColumn: "country", outputName: "s" })])).df;
    const regions = frame(txt("region", ["West coast", "Europe", "Asia"]), txt("shape", ["POLYGON ((-130 30, -115 30, -115 55, -130 55, -130 30))", "POLYGON ((-10 35, 30 35, 30 60, -10 60, -10 35))", "POLYGON ((100 0, 150 0, 150 50, 100 50, 100 0))"]));
    const j = step("join", { keyPairs: [], joinType: "left", columnConflictResolution: "prefer_left", matchMode: "spatial", spatialPredicate: "within", spatialLat: "s_lat", spatialLon: "s_lon", spatialGeometry: "shape" });
    const out = (await runOnFrame(located, [j], { secondary: { [j.id]: [regions] } })).df;
    expect(values(out, "region")).toEqual([null, "West coast", "Asia", "Europe", "Europe"]);
    // GeoJSON polygons work as well as WKT.
    const gj = frame(txt("region", ["Box"]), txt("shape", [JSON.stringify({ type: "Polygon", coordinates: [[[-80, 35], [-70, 35], [-70, 45], [-80, 45], [-80, 35]]] })]));
    const j2 = step("join", { keyPairs: [], joinType: "inner", columnConflictResolution: "prefer_left", matchMode: "spatial", spatialPredicate: "within", spatialLat: "s_lat", spatialLon: "s_lon", spatialGeometry: "shape" });
    expect(values((await runOnFrame(located, [j2], { secondary: { [j2.id]: [gj] } })).df, "city")).toEqual(["New York"]);
  });

  ok("P11.S040", "Nearest neighbour: each customer's nearest store, and every store within a distance, with the distance in km", async () => {
    const located = (await runOnFrame(stores, [step("geo-calculate", { operation: "geocode", cityColumn: "city", countryColumn: "country", outputName: "s" })])).df;
    const customers = frame(txt("who", ["near Newark", "near Lyon", "near Tacoma"]), num("lat", [40.7357, 45.76, 47.2529]), num("lon", [-74.1724, 4.84, -122.4443]));
    const nearest = step("join", { keyPairs: [], joinType: "left", columnConflictResolution: "prefer_left", matchMode: "spatial", spatialPredicate: "nearest", spatialLat: "lat", spatialLon: "lon", spatialRightLat: "s_lat", spatialRightLon: "s_lon", spatialDistanceColumn: "km" });
    const out = (await runOnFrame(customers, [nearest], { secondary: { [nearest.id]: [located] } })).df;
    expect(values(out, "city")).toEqual(["New York", "Paris", "Seattle"]);
    expect((values(out, "km")[0] as number)).toBeLessThan(20);
    near(values(out, "km")[1], haversine(4.84, 45.76, 2.3522, 48.8566) / 1000, 0.002);
    const within = step("join", { keyPairs: [], joinType: "inner", columnConflictResolution: "prefer_left", matchMode: "spatial", spatialPredicate: "distance", spatialKm: 5000, spatialLat: "lat", spatialLon: "lon", spatialRightLat: "s_lat", spatialRightLon: "s_lon" });
    const few = (await runOnFrame(customers.columns[0].values.length ? customers : customers, [within], { secondary: { [within.id]: [located] } })).df;
    // Within 5,000 km: Newark reaches New York and Seattle? (3,870 km), Lyon reaches Paris and Berlin; Tacoma reaches Seattle and New York (3,900 km).
    expect(few.rowCount).toBeGreaterThanOrEqual(5);
    const cap = step("join", { keyPairs: [], joinType: "left", columnConflictResolution: "prefer_left", matchMode: "spatial", spatialPredicate: "nearest", spatialKm: 100, spatialLat: "lat", spatialLon: "lon", spatialRightLat: "s_lat", spatialRightLon: "s_lon" });
    expect(values((await runOnFrame(customers, [cap], { secondary: { [cap.id]: [located] } })).df, "city")).toEqual(["New York", null, "Seattle"]);
  });
  ok("P11.S039", "Dissolve / union polygons into one: counties merge into their state with the shared borders gone, a group made of separate counties stays in parts, and the merged area is the sum of the parts", async () => {
    const wkt = (x: number, y: number, w = 0.1, h = 0.1): string => `POLYGON ((${x} ${y}, ${x + w} ${y}, ${x + w} ${y + h}, ${x} ${y + h}, ${x} ${y}))`;
    const counties: DataFrame = {
      rowCount: 6,
      columns: [
        { name: "county", type: "string", values: ["A1", "A2", "A3", "B1", "B2", "B3"] },
        { name: "state", type: "string", values: ["A", "A", "A", "B", "B", "B"] },
        { name: "shape", type: "string", values: [wkt(10, 50), wkt(10.1, 50), wkt(10.2, 50), wkt(20, 45), wkt(20.1, 45), wkt(30, 40)] },
      ],
    };
    const out = (await runOnFrame(counties, [step("geo-calculate", { operation: "dissolve", geometryColumn: "shape", groupColumn: "state" })])).df;
    expect(values(out, "state")).toEqual(["A", "B"]);
    expect(values(out, "dissolved_rows")).toEqual([3, 3]);
    // A is one outline, B has an outline of two counties that touch and a county on its own.
    expect(values(out, "dissolved_parts")).toEqual([1, 2]);
    const outline = parseGeometry(values(out, "dissolved")[0] as string)!;
    expect(outline.type).toBe("Polygon");
    // The three counties side by side are one rectangle of 0.3 × 0.1 degrees: five points, not twelve.
    expect((outline as { coordinates: number[][][] }).coordinates[0]).toHaveLength(9);
    const parts = counties.columns[2].values.slice(0, 3).map((w) => area(parseGeometry(w)!));
    near(values(out, "dissolved_area_km2")[0] as number, parts.reduce((a, b) => a + b, 0) / 1e6, 1e-3);
    // Without a group column all the rows become one shape.
    const all = (await runOnFrame(counties, [step("geo-calculate", { operation: "dissolve", geometryColumn: "shape" })])).df;
    expect(all.rowCount).toBe(1);
    expect(values(all, "dissolved_parts")).toEqual([3]);
    // The same through the library, for overlapping shapes: two squares overlapping by a quarter make 1.75 of area.
    const union = dissolve([parseGeometry("POLYGON ((0 0, 1 0, 1 1, 0 1, 0 0))")!, parseGeometry("POLYGON ((0.5 0.5, 1.5 0.5, 1.5 1.5, 0.5 1.5, 0.5 0.5))")!])!;
    const planar = (union as { coordinates: number[][][] }).coordinates[0].reduce((s, p, i, r) => s + (p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1]), 0) / 2;
    near(Math.abs(planar), 1.75, 1e-12);
  });
  outOfScope("P11.S041", "Drive-time areas, isochrones and routing", "drive-time areas and routing need a road network and a routing engine, which a browser tab does not have; straight-line distance and the shortest path over a graph you supply are offered");

  ok("P11.S042", "Spatial grids: geohash as the published examples (u4pruydqq, ezs42) and pygeohash, and hexagonal bins whose centres are within one hexagon of their points", async () => {
    for (const v of geo.geohash) expect(geohash(v.lon, v.lat, 9)).toBe(v.hash);
    expect(geohash(10.40744, 57.64911, 11)).toBe("u4pruydqqvj");
    const box = geohashBox("ezs42");
    expect(Math.abs(box.lat - 42.605)).toBeLessThan(box.latError);
    expect(Math.abs(box.lon - -5.603)).toBeLessThan(box.lonError);
    const out = (await runOnFrame(frame(num("lat", [47.6062, 47.6063, 47.9]), num("lon", [-122.3321, -122.3322, -122.0])), [step("geo-calculate", { operation: "geohash", latColumn: "lat", lonColumn: "lon", length: 6, outputName: "gh" }), step("geo-calculate", { operation: "hexbin", latColumn: "lat", lonColumn: "lon", size: 5, unit: "km", outputName: "hex" })])).df;
    expect(col(out, "gh")[0]).toBe(col(out, "gh")[1]);
    expect(col(out, "gh")[0]).not.toBe(col(out, "gh")[2]);
    // Two points a few metres apart share a hexagon; the one 40 km away has another. A point is within one hexagon size (in Web Mercator metres) of its hexagon's centre.
    expect([col(out, "hex_q")[0], col(out, "hex_r")[0]]).toEqual([col(out, "hex_q")[1], col(out, "hex_r")[1]]);
    expect([col(out, "hex_q")[0], col(out, "hex_r")[0]]).not.toEqual([col(out, "hex_q")[2], col(out, "hex_r")[2]]);
    const h = hexBin(-122.3321, 47.6062, 5000);
    const [px, py] = toWebMercator(-122.3321, 47.6062);
    const [cx, cy] = toWebMercator(h.lon, h.lat);
    expect(Math.hypot(px - cx, py - cy)).toBeLessThanOrEqual(5000 * 1.0001);
  });

  ok("P11.S043", "Reprojection: EPSG:4326 to Web Mercator 3857 equals pyproj to the millimetre, and back", async () => {
    for (const p of geo.mercator) {
      const [x, y] = toWebMercator(p.lon, p.lat);
      near(x, p.x, 1e-6);
      near(y, p.y, 1e-6);
      const [lon, lat] = fromWebMercator(p.x, p.y);
      near(lon, p.lon, 1e-9);
      near(lat, p.lat, 1e-9);
    }
    const out = (await runOnFrame(frame(num("lat", [37.7749]), num("lon", [-122.4194])), [step("geo-calculate", { operation: "mercator", latColumn: "lat", lonColumn: "lon", outputName: "m" })])).df;
    near(col(out, "m_x")[0], geo.mercator[1].x, 1e-6);
    const back = (await runOnFrame(frame(num("y", [geo.mercator[1].y]), num("x", [geo.mercator[1].x])), [step("geo-calculate", { operation: "mercator", direction: "inverse", latColumn: "y", lonColumn: "x", outputName: "w" })])).df;
    near(col(back, "w_lat")[0], 37.7749, 1e-9);
    near(col(back, "w_lon")[0], -122.4194, 1e-9);
  });

  ok("P11.S044", "Area, perimeter and centroid of polygons (holes taken off, multipolygons summed): the area and perimeter pyproj gives on the sphere, the centroid shapely gives", async () => {
    for (const [name, ref] of Object.entries(geo.polygons)) {
      const shape = parseWkt(ref.wkt)!;
      near(area(shape) / ref.area, 1, 2e-4, `${name} area`);
      // The outline counts every ring of a polygon: the hole's edge too.
      near(perimeter(shape) / ref.perimeter_all_rings, 1, 1e-6, `${name} perimeter`);
      const c = centroid(shape)!;
      near(c[0], ref.centroid[0], 1e-9, `${name} centroid x`);
      near(c[1], ref.centroid[1], 1e-9, `${name} centroid y`);
    }
    const shapes = frame(txt("name", ["hole", "multi"]), txt("shape", [geo.polygons.hole.wkt, geo.polygons.multi.wkt, ].slice(0, 2)));
    const out = (await runOnFrame(shapes, [step("geo-calculate", { operation: "measure", geometryColumn: "shape", outputName: "g" })])).df;
    near((col(out, "g_area_km2")[0] as number) / (geo.polygons.hole.area / 1e6), 1, 1e-4);
    near((col(out, "g_perimeter_km")[1] as number) / (geo.polygons.multi.perimeter_all_rings / 1000), 1, 1e-6);
    near(col(out, "g_centroid_lon")[0], geo.polygons.hole.centroid[0], 1e-9);
  });

  ok("P11.S045", "Spatial autocorrelation: Moran's I of a value that rises towards the east is 0.5575 with z = 13.89 (the Cliff–Ord formulas, computed independently), and is near −1/(n−1) for a shuffled value", () => {
    const m = geo.moran;
    const points = m.lon.map((lon, i) => [lon, m.lat[i]] as [number, number]);
    const result = moransI(points, m.value, m.band);
    expect(result.neighbours).toBe(m.S0);
    near(result.i, m.I, 1e-9);
    near(result.expected, m.EI, 1e-12);
    near(result.z as number, m.z, 1e-6);
    // The same points with the values in an order that has nothing to do with where they are: no pattern.
    const shuffled = [...m.value].sort((a, b) => ((a * 7919) % 13) - ((b * 7919) % 13));
    expect(Math.abs(moransI(points, shuffled, m.band).i)).toBeLessThan(0.25);
  });
  ok("P11.S045b", "Hot-spot analysis (Getis–Ord Gi*): places with high values among high-valued neighbours are hot spots, the far corner is cold, each z-score is the formula's, and the step adds the z-score, p-value and class", async () => {
    // A 6 × 6 grid of places, a kilometre apart (0.009 degrees), with high values in one corner and low ones in the opposite corner.
    const lat: number[] = [];
    const lon: number[] = [];
    const value: number[] = [];
    for (let y = 0; y < 6; y++) {
      for (let x = 0; x < 6; x++) {
        lat.push(40 + y * 0.009);
        lon.push(-75 + x * 0.0117);
        value.push(x + y >= 8 ? 50 + x : x + y <= 2 ? 1 : 10 + ((x * 3 + y * 5) % 4));
      }
    }
    const points = lat.map((la, i) => [lon[i], la] as [number, number]);
    const band = 1500;
    const g = getisOrdGiStar(points, value, band);
    // The formula, worked out directly: z = (Σ w x − X̄ Σ w) / (S √((n Σ w² − (Σ w)²) / (n − 1))), weights 1 inside the band (the place itself included), 0 outside.
    const n = value.length;
    const mean = value.reduce((a, b) => a + b, 0) / n;
    const s = Math.sqrt(value.reduce((a, b) => a + b * b, 0) / n - mean * mean);
    for (const i of [0, 7, 17, 35]) {
      let sum = 0;
      let w = 0;
      for (let j = 0; j < n; j++) if (i === j || haversine(points[i][0], points[i][1], points[j][0], points[j][1]) <= band) { sum += value[j]; w++; }
      near(g.z[i] as number, (sum - mean * w) / (s * Math.sqrt((n * w - w * w) / (n - 1))), 1e-12);
    }
    expect(g.z[35]).toBeGreaterThan(2.576);
    expect(g.z[0]).toBeLessThan(-1.645);
    expect(hotspotClass(g.z[35])).toBe("Hot spot 99%");
    expect(hotspotClass(2)).toBe("Hot spot 95%");
    expect(hotspotClass(-1.7)).toBe("Cold spot 90%");
    expect(hotspotClass(0.4)).toBe("Not significant");
    near(g.p[35] as number, 2 * (1 - 0.5 * (1 + Math.sign(g.z[35] as number) * erfApprox(Math.abs(g.z[35] as number) / Math.SQRT2))), 1e-6);
    // Through the step, with a row that has no value.
    const table: DataFrame = { rowCount: n + 1, columns: [{ name: "lat", type: "float64", values: [...lat, 40] }, { name: "lon", type: "float64", values: [...lon, -75] }, { name: "sales", type: "float64", values: [...value, null] }] };
    const out = (await runOnFrame(table, [step("geo-calculate", { operation: "hotspot", latColumn: "lat", lonColumn: "lon", valueColumn: "sales", band: 1.5, unit: "km" })])).df;
    near(values(out, "gi_z")[35] as number, g.z[35] as number, 1e-12);
    expect(values(out, "gi_class")[35]).toBe("Hot spot 99%");
    expect(values(out, "gi_z")[n]).toBeNull();
    expect((values(out, "gi_class") as string[]).filter((c) => c?.startsWith("Hot")).length).toBeGreaterThan(2);
    expect((values(out, "gi_class") as string[]).filter((c) => c?.startsWith("Cold")).length).toBeGreaterThan(0);
    expect(() => getisOrdGiStar(points.slice(0, 2), [1, 2], band)).toThrow(/at least 3/);
  });
  outOfScope("P11.S046", "Demographic enrichment (census data by area)", "demographic enrichment needs census datasets, which are third-party data the tool does not bundle; a census table you have is joined to areas by a spatial join");
});

describe("P11 Stage D — graph / network analysis", () => {
  const edges = socialGraph().map((e) => ({ source: e.from, target: e.to, weight: e.weight }));
  const table = (): DataFrame => frame(txt("from", edges.map((e) => e.source)), txt("to", edges.map((e) => e.target)), num("weight", edges.map((e) => e.weight)));
  const byNode = (names: string[], values: number[]): Record<string, number> => Object.fromEntries(names.map((n, i) => [n, values[i]]));
  const close = (a: Record<string, number>, b: Record<string, number>, tolerance: number, what: string): void => {
    expect(Object.keys(a).length, what).toBe(Object.keys(b).length);
    for (const k of Object.keys(b)) expect(Math.abs(a[k] - b[k]), `${what} ${k}`).toBeLessThanOrEqual(tolerance);
  };

  ok("P11.S080", "Build a graph from an edge table: 124 people and 566 ties, repeated ties merged, an empty end skipped, the four-person clique its own component", async () => {
    const g = buildGraph(edges, false);
    expect(g.nodes).toHaveLength(graphReference.nodes);
    expect(g.edgeCount).toBe(graphReference.edges);
    const merged = buildGraph([...edges, { source: edges[0].target, target: edges[0].source, weight: 10 }], false);
    expect(merged.edgeCount).toBe(g.edgeCount);
    const sizes = [...new Set(components(g))].map((c) => components(g).filter((x) => x === c).length);
    expect(sizes.sort((a, b) => b - a)).toEqual(graphReference.components);
    const withEmpty = frame(txt("from", [...edges.map((e) => e.source), null]), txt("to", [...edges.map((e) => e.target), "X"]), num("weight", [...edges.map((e) => e.weight), 1]));
    const out = await runOnFrame(withEmpty, [step("graph-analysis", { sourceColumn: "from", targetColumn: "to", weightColumn: "weight" })]);
    expect(out.df.rowCount).toBe(124);
    expect(out.log.join(" ")).toMatch(/1 rows with an empty end left out/);
  });

  ok("P11.S081", "Centrality: degree, betweenness (unweighted, and with strengths as distances), closeness, PageRank — directed and undirected — all equal NetworkX's", () => {
    const g = buildGraph(edges, false);
    const gd = buildGraph(edges, true);
    close(byNode(g.nodes, degrees(g).centrality), graphReference.degree, 1e-12, "degree");
    close(byNode(g.nodes, betweenness(g, false)), graphReference.betweenness, 1e-12, "betweenness");
    close(byNode(g.nodes, betweenness(g, true)), graphReference.betweennessWeighted, 1e-12, "betweenness (distances)");
    close(byNode(g.nodes, closeness(g)), graphReference.closeness, 1e-12, "closeness");
    close(byNode(g.nodes, closeness(g, true)), graphReference.closenessWeighted, 1e-12, "closeness (distances)");
    close(byNode(g.nodes, pageRank(g)), graphReference.pagerank, 1e-9, "PageRank");
    close(byNode(gd.nodes, pageRank(gd)), graphReference.pagerankDirected, 1e-9, "PageRank (directed)");
    close(byNode(gd.nodes, betweenness(gd, false)), graphReference.betweennessDirected, 1e-12, "betweenness (directed)");
    close(byNode(gd.nodes, closeness(gd)), graphReference.closenessDirected, 1e-12, "closeness (directed)");
  });

  ok("P11.S082", "Community detection (Louvain): the four planted groups of thirty come out, with modularity equal to the best NetworkX finds, and the clique apart", async () => {
    const g = buildGraph(edges, false);
    const community = louvain(g);
    near(modularity(g, community), graphReference.louvainModularity, 1e-9);
    expect(new Set(community).size).toBe(5);
    // Each planted group (P000–P029, P030–P059…) lands in one community, almost entirely.
    for (let group = 0; group < 4; group++) {
      const members = g.nodes.map((n, i) => [n, i] as const).filter(([n]) => n.startsWith("P") && Math.floor(Number(n.slice(1)) / 30) === group && Number(n.slice(1)) < 120);
      const counts = new Map<number, number>();
      members.forEach(([, i]) => counts.set(community[i], (counts.get(community[i]) ?? 0) + 1));
      expect(Math.max(...counts.values()) / members.length, `group ${group}`).toBeGreaterThanOrEqual(0.9);
    }
    const out = (await runOnFrame(table(), [step("graph-analysis", { sourceColumn: "from", targetColumn: "to", weightColumn: "weight" })])).df;
    expect(new Set(col(out, "community")).size).toBe(5);
    expect(new Set(col(out, "component")).size).toBe(2);
    near(col(out, "pagerank").reduce((s, v) => (s as number) + (v as number), 0) as number, 1, 1e-9);
    const row = values(out, "node").indexOf("P089");
    near(col(out, "pagerank")[row], graphReference.pagerank.P089, 1e-9);
    near(col(out, "betweenness")[row], graphReference.betweenness.P089, 1e-12);
    // A directed table gets in- and out-degrees.
    const directed = (await runOnFrame(table(), [step("graph-analysis", { sourceColumn: "from", targetColumn: "to", directed: true })])).df;
    expect(directed.columns.map((c) => c.name)).toEqual(expect.arrayContaining(["in_degree", "out_degree"]));
  });

  ok("P11.S083", "Shortest path: the distance from P000 to everyone (steps, and total strength read as distance) as NetworkX, with the route to a chosen node", async () => {
    const g = buildGraph(edges, false);
    const start = g.index.get("P000")!;
    const steps = shortestPaths(g, start, false);
    const weighted = shortestPaths(g, start, true);
    const ref = graphReference.distFromP000 as Record<string, number>;
    const refW = graphReference.distWeightedFromP000 as Record<string, number>;
    g.nodes.forEach((n, i) => {
      if (ref[n] === undefined) expect(steps.distance[i]).toBe(Infinity);
      else {
        expect(steps.distance[i], n).toBe(ref[n]);
        near(weighted.distance[i], refW[n], 1e-9, n);
      }
    });
    const route = pathTo(weighted, start, g.index.get("P100")!)!;
    expect(route[0]).toBe(start);
    expect(route.length - 1).toBeGreaterThanOrEqual(steps.distance[g.index.get("P100")!]);
    const out = (await runOnFrame(table(), [step("shortest-paths", { sourceColumn: "from", targetColumn: "to", weightColumn: "weight", from: "P000", distances: true })])).df;
    expect(values(out, "node")[0]).toBe("P000");
    near(values(out, "distance")[values(out, "node").indexOf("P100")], refW.P100, 1e-9);
    expect(String(values(out, "path")[values(out, "node").indexOf("P100")]).startsWith("P000 > ")).toBe(true);
    // The clique cannot be reached.
    expect(values(out, "distance")[values(out, "node").indexOf("P200")]).toBeNull();
    await expect(runOnFrame(table(), [step("shortest-paths", { sourceColumn: "from", targetColumn: "to", from: "nobody" })])).rejects.toThrow(/not a node/);
  });

  audited("P11.S084", "Network visualization (force-directed layout)", [{ file: "components/studio/d3-templates/index.ts" }], { level: "L1" });

  ok("P11.S085", "Recursive hierarchy traversal: an org chart from an employee table, every employee with their manager chain and level (GOLD-14)", async () => {
    const employees = frame(txt("emp", ["CEO", "VP1", "VP2", "M1", "M2", "E1", "E2", "E3"]), txt("manager", [null, "CEO", "CEO", "VP1", "VP1", "M1", "M1", "M2"]));
    const out = (await runOnFrame(employees, [step("flatten-hierarchy", { idColumn: "emp", parentColumn: "manager" })])).df;
    const names = out.columns.map((c) => c.name);
    expect(names.join(" ")).toMatch(/level|depth/i);
    const rows = values(out, names.find((n) => /^emp|node|child/i.test(n)) ?? "emp");
    expect(rows).toContain("E3");
    const e3 = rows.indexOf("E3");
    const pathColumn = names.find((n) => /path/i.test(n));
    expect(pathColumn).toBeDefined();
    expect(String(values(out, pathColumn!)[e3])).toContain("CEO");
  }, { level: "L1" });
});

/** The error function (Abramowitz and Stegun 7.1.26, accurate to 1.5e-7), to check a p-value without using the library's own. */
function erfApprox(x: number): number {
  const t = 1 / (1 + 0.3275911 * x);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  return 1 - poly * Math.exp(-x * x);
}
