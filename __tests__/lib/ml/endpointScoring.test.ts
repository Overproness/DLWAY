// Scoring rows through a hosted model endpoint, against a stand-in service that behaves like the real ones (it reads the body in the format it is sent and answers the way the service would).
import { describe, expect, it } from "vitest";
import { atPath, buildBody, columnsOfPredictions, endpointProblem, readPredictions, scoreWithEndpoint, type EndpointSettings } from "../../../lib/ml/endpointScoring";

const columns = ["age", "plan"];
const rows = [[31, "pro"], [52, "free"], [19, "pro"], [44, null], [67, "free"]];

interface Call { url: string; headers: Record<string, string>; body: string }
function service(handler: (call: Call, n: number) => { status?: number; body: string; type?: string; headers?: Record<string, string> }): { fetchImpl: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const call = { url, headers: init.headers as Record<string, string>, body: String(init.body) };
    calls.push(call);
    const r = handler(call, calls.length);
    return new Response(r.body, { status: r.status ?? 200, headers: { "content-type": r.type ?? "application/json", ...(r.headers ?? {}) } });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

describe("request bodies", () => {
  it("records, instances, columns-and-data and CSV, as the services read them", () => {
    expect(JSON.parse(buildBody({ format: "records" }, columns, rows.slice(0, 2)).body)).toEqual({ inputs: [{ age: 31, plan: "pro" }, { age: 52, plan: "free" }] });
    expect(JSON.parse(buildBody({ format: "records", bodyKey: "" }, columns, rows.slice(0, 1)).body)).toEqual([{ age: 31, plan: "pro" }]);
    expect(JSON.parse(buildBody({ format: "instances" }, columns, rows.slice(0, 2)).body)).toEqual({ instances: [[31, "pro"], [52, "free"]] });
    expect(JSON.parse(buildBody({ format: "columns-data" }, columns, rows.slice(0, 2)).body)).toEqual({ input_data: { columns, data: [[31, "pro"], [52, "free"]] } });
    expect(JSON.parse(buildBody({ format: "columns-data", bodyKey: "dataframe_split" }, columns, rows.slice(0, 1)).body)).toEqual({ dataframe_split: { columns, data: [[31, "pro"]] } });
    const csv = buildBody({ format: "csv" }, ["note", "n"], [["hello, \"world\"", 1], [null, 2]]);
    expect(csv.contentType).toBe("text/csv");
    expect(csv.body).toBe('note,n\n"hello, ""world""",1\n,2');
  });
  it("refuses an address that is not usable", () => {
    expect(endpointProblem("ftp://x.example/score")).toMatch(/http/);
    expect(endpointProblem("https://user:pw@x.example/score")).toMatch(/no user name/);
    expect(endpointProblem("not a url")).toMatch(/valid URL/);
    expect(endpointProblem("https://x.example/score")).toBeNull();
  });
});

describe("reading answers", () => {
  it("finds the predictions by a path, and checks there is one for each row", () => {
    expect(atPath({ result: { scores: [1, 2] } }, "result.scores")).toEqual([1, 2]);
    expect(atPath([{ outputs: [5] }], "0.outputs.0")).toBe(5);
    expect(readPredictions('{"predictions":[0.1,0.9]}', "application/json", "predictions", 2)).toEqual([0.1, 0.9]);
    expect(readPredictions("[1,2,3]", "application/json", "", 3)).toEqual([1, 2, 3]);
    expect(readPredictions("0.2\n0.8\n", "text/plain", "", 2)).toEqual([0.2, 0.8]);
    expect(() => readPredictions('{"predictions":[1]}', "application/json", "predictions", 2)).toThrow(/returned 1 prediction for 2 rows/);
    expect(() => readPredictions('{"x":1}', "application/json", "predictions", 1)).toThrow(/nothing at "predictions"/);
    expect(() => readPredictions('{"predictions":5}', "application/json", "predictions", 1)).toThrow(/not a list/);
    expect(() => readPredictions("{broken", "application/json", "", 1)).toThrow(/not valid JSON/);
  });
  it("turns predictions into columns: values, class probabilities and objects", () => {
    expect(columnsOfPredictions("prediction", [1.5, null, 2])).toEqual([{ name: "prediction", type: "float64", values: [1.5, null, 2] }]);
    expect(columnsOfPredictions("label", ["a", "b"])[0].type).toBe("string");
    const probabilities = columnsOfPredictions("p", [[0.2, 0.8], [0.7, 0.3]]);
    expect(probabilities.map((c) => c.name)).toEqual(["p", "p_1", "p_2"]);
    expect(probabilities[0].values).toEqual([1, 0]);
    expect(probabilities[2].values).toEqual([0.8, 0.3]);
    const objects = columnsOfPredictions("out", [{ label: "yes", score: 0.9 }, { label: "no", score: 0.2 }]);
    expect(objects.map((c) => c.name)).toEqual(["out_label", "out_score"]);
    expect(objects[1].type).toBe("float64");
    expect(columnsOfPredictions("p", [[0.4], [0.6]])).toEqual([{ name: "p", type: "float64", values: [0.4, 0.6] }]);
  });
});

describe("scoring with an endpoint", () => {
  const base: EndpointSettings = { url: "https://models.example/score", format: "records", responsePath: "predictions", outputColumn: "churn_risk", batchSize: 2 };

  it("sends the rows in batches with the headers, and puts the answers back in order", async () => {
    const { fetchImpl, calls } = service((call) => {
      const sent = JSON.parse(call.body).inputs as { age: number }[];
      return { body: JSON.stringify({ predictions: sent.map((r) => r.age / 100) }) };
    });
    const progress: number[] = [];
    const out = await scoreWithEndpoint({ ...base, headers: [{ name: "Authorization", value: "Bearer abc" }, { name: " ", value: "ignored" }] }, columns, rows, { fetchImpl, onProgress: (done) => progress.push(done) });
    expect(calls).toHaveLength(3);
    expect(calls.every((c) => c.headers.Authorization === "Bearer abc" && c.headers["Content-Type"] === "application/json")).toBe(true);
    expect(out.columns).toEqual([{ name: "churn_risk", type: "float64", values: [0.31, 0.52, 0.19, 0.44, 0.67] }]);
    expect(out.requests).toBe(3);
    expect(progress).toEqual([2, 4, 5]);
  });

  it("retries a busy service with its Retry-After, and gives up with the reason after the last try", async () => {
    let busy = 2;
    const sleeps: number[] = [];
    const retries: string[] = [];
    const { fetchImpl } = service(() => (busy-- > 0 ? { status: 429, body: "slow down", headers: { "retry-after": "2" } } : { body: '{"predictions":[1,2]}' }));
    const ok = await scoreWithEndpoint({ ...base, batchSize: 2 }, columns, rows.slice(0, 2), { fetchImpl, sleep: async (ms) => void sleeps.push(ms), onRetry: (m) => retries.push(m) });
    expect(ok.columns[0].values).toEqual([1, 2]);
    expect(ok.retries).toBe(2);
    expect(sleeps).toEqual([2000, 2000]);
    expect(retries[0]).toMatch(/429/);
    const down = service(() => ({ status: 503, body: "unavailable" }));
    await expect(scoreWithEndpoint({ ...base, retries: 1 }, columns, rows, { fetchImpl: down.fetchImpl, sleep: async () => {} })).rejects.toThrow(/answered 503.*unavailable/);
    expect(down.calls).toHaveLength(2);
  });

  it("reports a refusal, a wrong count and an unreachable service plainly", async () => {
    await expect(scoreWithEndpoint(base, columns, rows, { fetchImpl: service(() => ({ status: 401, body: "bad key" })).fetchImpl })).rejects.toThrow(/answered 401: bad key/);
    await expect(scoreWithEndpoint(base, columns, rows, { fetchImpl: service(() => ({ body: '{"predictions":[1]}' })).fetchImpl })).rejects.toThrow(/returned 1 prediction for 2 rows/);
    const unreachable = (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch;
    await expect(scoreWithEndpoint(base, columns, rows, { fetchImpl: unreachable })).rejects.toThrow(/Couldn't reach models\.example.*CORS/);
    await expect(scoreWithEndpoint({ ...base, url: "ftp://x" }, columns, rows)).rejects.toThrow(/http/);
  });

  it("works with the other shapes: Vertex instances with class probabilities, and SageMaker CSV", async () => {
    const vertex = service((call) => ({ body: JSON.stringify({ predictions: (JSON.parse(call.body).instances as unknown[]).map(() => [0.3, 0.7]) }) }));
    const a = await scoreWithEndpoint({ ...base, format: "instances", outputColumn: "p", batchSize: 10 }, columns, rows, { fetchImpl: vertex.fetchImpl });
    expect(a.columns.map((c) => c.name)).toEqual(["p", "p_1", "p_2"]);
    expect(a.columns[0].values).toEqual([1, 1, 1, 1, 1]);
    const sage = service((call) => ({ type: "text/csv", body: call.body.split("\n").slice(1).map((_, i) => String(i / 10)).join("\n") }));
    const b = await scoreWithEndpoint({ ...base, format: "csv", responsePath: "", batchSize: 10 }, columns, rows, { fetchImpl: sage.fetchImpl });
    expect(sage.calls[0].headers["Content-Type"]).toBe("text/csv");
    expect(b.columns[0].values).toEqual([0, 0.1, 0.2, 0.3, 0.4]);
  });

  it("stops when cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(scoreWithEndpoint(base, columns, rows, { fetchImpl: service(() => ({ body: "{}" })).fetchImpl, signal: controller.signal })).rejects.toThrow(/Cancelled/);
  });
});
