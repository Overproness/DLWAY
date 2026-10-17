// An interpreter for the ONNX ai.onnx.ml operators the classical exporter writes (LinearRegressor, LinearClassifier, TreeEnsembleRegressor, TreeEnsembleClassifier), written from the operator definitions and sharing no code
// with the exporter or the reader in lib/ml/classical/onnx.ts: a file that only reads back through our own reader would fail here. Arithmetic on the inputs and thresholds is in float32, as in a runtime.

interface Wire { field: number; wire: number; value?: bigint; data?: Uint8Array }
function wire(bytes: Uint8Array): Wire[] {
  const out: Wire[] = [];
  let i = 0;
  const varint = (): bigint => {
    let r = BigInt(0);
    let s = BigInt(0);
    for (;;) {
      const b = bytes[i++];
      r |= BigInt(b & 0x7f) << s;
      if (!(b & 0x80)) return r;
      s += BigInt(7);
    }
  };
  while (i < bytes.length) {
    const key = Number(varint());
    const w = key & 7;
    if (w === 0) out.push({ field: key >> 3, wire: w, value: varint() });
    else if (w === 2) {
      const n = Number(varint());
      out.push({ field: key >> 3, wire: w, data: bytes.subarray(i, i + n) });
      i += n;
    } else if (w === 5) {
      out.push({ field: key >> 3, wire: w, data: bytes.subarray(i, i + 4) });
      i += 4;
    }
  }
  return out;
}
const str = (b: Uint8Array): string => new TextDecoder().decode(b);
const floatsOf = (b: Uint8Array): number[] => Array.from({ length: b.length / 4 }, (_, k) => new DataView(b.buffer, b.byteOffset + 4 * k, 4).getFloat32(0, true));
const intsOf = (b: Uint8Array): number[] => {
  const out: number[] = [];
  let r = BigInt(0);
  let s = BigInt(0);
  for (const byte of b) {
    r |= BigInt(byte & 0x7f) << s;
    if (byte & 0x80) s += BigInt(7);
    else {
      out.push(Number(BigInt.asIntN(64, r)));
      r = BigInt(0);
      s = BigInt(0);
    }
  }
  return out;
};

export interface Op { type: string; domain: string; attrs: Record<string, number | string | number[] | string[]> }
export function readOp(bytes: Uint8Array): Op {
  const graph = wire(bytes).find((f) => f.field === 7)!.data!;
  const nodeBytes = wire(graph).find((f) => f.field === 1)!.data!;
  const op: Op = { type: "", domain: "", attrs: {} };
  for (const f of wire(nodeBytes)) {
    if (f.field === 4) op.type = str(f.data!);
    else if (f.field === 7) op.domain = str(f.data!);
    else if (f.field === 5) {
      const a = wire(f.data!);
      const name = str(a.find((x) => x.field === 1)!.data!);
      const type = Number(a.find((x) => x.field === 20)!.value);
      if (type === 2) op.attrs[name] = Number(BigInt.asIntN(64, a.find((x) => x.field === 3)!.value!));
      else if (type === 3) op.attrs[name] = str(a.find((x) => x.field === 4)!.data!);
      else if (type === 6) op.attrs[name] = floatsOf(a.find((x) => x.field === 7)!.data!);
      else if (type === 7) op.attrs[name] = intsOf(a.find((x) => x.field === 8)!.data!);
      else if (type === 8) op.attrs[name] = a.filter((x) => x.field === 9).map((x) => str(x.data!));
    }
  }
  return op;
}

const f32 = (v: number): number => Math.fround(v);

/** Runs the one node of a model on rows of numbers (NaN for a missing value); returns the label and probabilities, or the numbers. */
export function runOnnx(bytes: Uint8Array, rows: number[][]): { label?: string[]; probabilities?: number[][]; values?: number[] } {
  const op = readOp(bytes);
  const a = op.attrs;
  const nums = (k: string): number[] => (a[k] as number[] | undefined) ?? [];
  const sigmoid = (z: number): number => 1 / (1 + Math.exp(-z));
  const softmax = (s: number[]): number[] => {
    const m = Math.max(...s);
    const e = s.map((v) => Math.exp(v - m));
    const t = e.reduce((x, y) => x + y, 0);
    return e.map((v) => v / t);
  };
  if (op.type === "LinearRegressor") {
    const w = nums("coefficients");
    return { values: rows.map((r) => r.reduce((s, v, j) => s + v * w[j], 0) + nums("intercepts")[0]) };
  }
  if (op.type === "LinearClassifier") {
    const classes = a.classlabels_strings as string[];
    const w = nums("coefficients");
    const per = w.length / classes.length;
    const probabilities = rows.map((r) => classes.map((_, c) => sigmoid(r.reduce((s, v, j) => s + v * w[c * per + j], 0) + nums("intercepts")[c])));
    return { probabilities, label: probabilities.map((p) => classes[p.indexOf(Math.max(...p))]) };
  }
  // Tree ensembles: for each tree, walk from node 0 (the root) by the comparison; add the weights of the leaf reached.
  const tree = nums("nodes_treeids");
  const id = nums("nodes_nodeids");
  const feat = nums("nodes_featureids");
  const modes = a.nodes_modes as string[];
  const val = nums("nodes_values");
  const tr = nums("nodes_truenodeids");
  const fa = nums("nodes_falsenodeids");
  const miss = nums("nodes_missing_value_tracks_true");
  const at = new Map(id.map((n, i) => [`${tree[i]}:${n}`, i]));
  const kind = op.type === "TreeEnsembleRegressor" ? "target" : "class";
  const outputs = op.type === "TreeEnsembleRegressor" ? 1 : (a.classlabels_strings as string[]).length;
  // A classifier whose leaves only ever write to class 0 of two classes is the binary case: one score, and the other class is its complement.
  const binary = op.type === "TreeEnsembleClassifier" && outputs === 2 && new Set(nums("class_ids")).size === 1;
  const leafTree = nums(`${kind}_treeids`);
  const leafNode = nums(`${kind}_nodeids`);
  const leafOut = nums(`${kind}_ids`);
  const leafW = nums(`${kind}_weights`);
  const trees = [...new Set(tree)];
  const scores = rows.map((r) => {
    const s = new Array<number>(outputs).fill(0);
    for (const t of trees) {
      let n = 0;
      for (;;) {
        const i = at.get(`${t}:${n}`)!;
        if (modes[i] === "LEAF") break;
        const v = r[feat[i]];
        const goTrue = Number.isNaN(v) ? miss[i] === 1 : f32(v) <= val[i];
        n = goTrue ? tr[i] : fa[i];
      }
      leafTree.forEach((lt, k) => lt === t && leafNode[k] === n && (s[leafOut[k]] += leafW[k]));
    }
    return s;
  });
  const base = nums("base_values");
  const aggregate = (a.aggregate_function as string | undefined) ?? "SUM";
  if (op.type === "TreeEnsembleRegressor") return { values: scores.map((s) => (aggregate === "AVERAGE" ? s[0] / trees.length : s[0]) + (base[0] ?? 0)) };
  const classes = a.classlabels_strings as string[];
  const post = a.post_transform as string;
  const probabilities = scores.map((s) => {
    const withBase = s.map((v, k) => v + (base[k] ?? 0));
    if (post === "LOGISTIC") return binary ? [1 - sigmoid(withBase[0]), sigmoid(withBase[0])] : withBase.map(sigmoid);
    if (post === "SOFTMAX") return softmax(withBase);
    return withBase;
  });
  return { probabilities, label: probabilities.map((p) => classes[p.indexOf(Math.max(...p))]) };
}

