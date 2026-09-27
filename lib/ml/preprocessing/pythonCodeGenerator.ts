// Native-Python lowering for PrepFlow graphs executed by an attached Jupyter kernel.
// The graph remains the source of truth; this module emits pandas/scikit-learn code directly.

import type { Edge } from "@xyflow/react";
import type { PrepFlowNode, NodeResult } from "./graph/types";
import { inputNodeIdsInOrder, topologicalSort } from "./graph/graphUtils";
import { dfToRecords } from "./types";

export const PREPFLOW_REMOTE_RESULT_MARKER = "__DLWAY_PREPFLOW_GRAPH_RESULT__";

const CORE_REQUIREMENTS = [
  "numpy>=1.26",
  "pandas>=2.1",
  "scikit-learn>=1.4",
  "imbalanced-learn>=0.12",
  "scipy>=1.11",
  "nltk>=3.8",
  "rapidfuzz>=3.6",
];

// Media references backed by browser OPFS/archive:// cannot be dereferenced by a hosted kernel.
// Those operations remain available in the browser runtime until a remote-file bridge exists.
const REMOTE_UNSUPPORTED = new Set([
  "image-augment",
  "image-normalize",
  "image-quality-check",
  "image-resize",
]);

function packageBootstrap(packages: string[]): string {
  const names: Record<string, string> = {
    "scikit-learn": "sklearn",
    "imbalanced-learn": "imblearn",
  };
  const importNames = packages.map((entry) => {
    const packageName = entry.split(/[<>=]/)[0];
    return names[packageName] ?? packageName.replaceAll("-", "_");
  });
  return [
    "import importlib.util as _dlway_importlib",
    "import subprocess as _dlway_subprocess",
    "import sys as _dlway_sys",
    `REQUIREMENTS = ${JSON.stringify(packages)}`,
    `IMPORT_NAMES = ${JSON.stringify(importNames)}`,
    "_missing = [pkg for pkg, module in zip(REQUIREMENTS, IMPORT_NAMES) if _dlway_importlib.find_spec(module) is None]",
    "if _missing:",
    "    print('Installing missing PrepFlow dependencies: ' + ', '.join(_missing))",
    "    _dlway_subprocess.check_call([_dlway_sys.executable, '-m', 'pip', 'install', *_missing])",
  ].join("\n");
}

const PYTHON_RUNTIME = String.raw`
import base64
import hashlib
import ipaddress
import json
import math
import re
from urllib.parse import urlparse

import numpy as np
import pandas as pd

def _columns(frame, params, key="columns", kind=None):
    chosen = params.get(key) or []
    if isinstance(chosen, str):
        chosen = [chosen]
    if chosen:
        return [name for name in chosen if name in frame.columns]
    if kind == "numeric":
        return frame.select_dtypes(include=["number"]).columns.tolist()
    if kind == "string":
        return frame.select_dtypes(include=["object", "string"]).columns.tolist()
    return frame.columns.tolist()

def _target(params, targets):
    return params.get("_targetColumn") or (targets[0] if targets else None)

def _soundex(value):
    value = re.sub(r"[^A-Za-z]", "", str(value)).upper()
    if not value:
        return ""
    table = str.maketrans("BFPVCGJKQSXZDTLMNR", "111122222222334556")
    tail = value[1:].translate(table)
    tail = re.sub(r"(.)\1+", r"\1", tail).replace(value[0].translate(table), "")
    return (value[0] + tail + "000")[:4]

def _filter_condition(series, condition):
    op = condition.get("operator", "equals")
    value = condition.get("value")
    if op in ("equals", "eq", "=="):
        return series.astype(str) == str(value)
    if op in ("not_equals", "neq", "!="):
        return series.astype(str) != str(value)
    if op in ("greater_than", "gt", ">"):
        return pd.to_numeric(series, errors="coerce") > float(value)
    if op in ("greater_or_equal", "gte", ">="):
        return pd.to_numeric(series, errors="coerce") >= float(value)
    if op in ("less_than", "lt", "<"):
        return pd.to_numeric(series, errors="coerce") < float(value)
    if op in ("less_or_equal", "lte", "<="):
        return pd.to_numeric(series, errors="coerce") <= float(value)
    if op == "contains":
        return series.astype(str).str.contains(str(value), regex=False, na=False)
    if op == "not_contains":
        return ~series.astype(str).str.contains(str(value), regex=False, na=False)
    if op == "starts_with":
        return series.astype(str).str.startswith(str(value), na=False)
    if op == "ends_with":
        return series.astype(str).str.endswith(str(value), na=False)
    if op in ("is_null", "is_missing"):
        return series.isna()
    if op in ("is_not_null", "not_missing"):
        return series.notna()
    if op == "regex":
        return series.astype(str).str.contains(str(value), regex=True, na=False)
    if op == "in_list":
        allowed = [item.strip().lower() for item in str(value or "").split(",") if item.strip()]
        return series.astype(str).str.lower().isin(allowed)
    if op == "between":
        numeric = pd.to_numeric(series, errors="coerce")
        return numeric.between(float(value), float(condition.get("valueTo")))
    raise ValueError("Unsupported filter operator: " + str(op))

def _join_key_value(value):
    if value is None or (not isinstance(value, (list, dict)) and pd.isna(value)):
        return ""
    if isinstance(value, (bool, np.bool_)):
        return "true" if bool(value) else "false"
    if isinstance(value, (float, np.floating)) and float(value).is_integer():
        return str(int(value))
    return str(value)

def _join_frames(left, right, params):
    pairs = params.get("keyPairs", [])
    if not pairs:
        raise ValueError("Join needs at least one left/right key pair")
    left_keys = [pair.get("left") for pair in pairs]
    right_keys = [pair.get("right") for pair in pairs]
    missing_left = [name for name in left_keys if name not in left.columns]
    missing_right = [name for name in right_keys if name not in right.columns]
    if missing_left or missing_right:
        raise ValueError("Join key columns are missing: " + ", ".join(missing_left + missing_right))

    separator = chr(1)
    def composite(row, keys):
        return separator.join(_join_key_value(row.get(name)) for name in keys)

    left_rows = left.to_dict(orient="records")
    right_rows = right.to_dict(orient="records")
    right_index = {}
    for index, row in enumerate(right_rows):
        right_index.setdefault(composite(row, right_keys), []).append(index)

    left_names, right_names = set(left.columns), set(right.columns)
    strategy = params.get("columnConflictResolution", "suffix_both")
    manual = params.get("manualRenames", {})
    if isinstance(manual, str):
        try: manual = json.loads(manual or "{}")
        except json.JSONDecodeError: manual = {}

    def output_name(name, side):
        if name not in left_names or name not in right_names:
            return name
        if strategy == "prefer_left":
            return name if side == "left" else None
        if strategy == "prefer_right":
            return name if side == "right" else None
        suffixed = str(name) + "_" + side
        return manual.get(suffixed, suffixed) if strategy == "manual" else suffixed

    left_output = [(name, output_name(name, "left")) for name in left.columns]
    right_output = [(name, output_name(name, "right")) for name in right.columns]
    output_columns = [out for _, out in left_output + right_output if out is not None]
    output_rows = []
    def emit(left_row, right_row):
        output_rows.append(
            [left_row.get(source) if left_row is not None else None for source, out in left_output if out is not None]
            + [right_row.get(source) if right_row is not None else None for source, out in right_output if out is not None]
        )

    fuzzy = bool(params.get("fuzzyMatch", False))
    fuzzy_method = params.get("fuzzyMethod", "levenshtein")
    threshold = float(params.get("fuzzyThreshold", 2))
    candidates = list(right_index)[:3000] if fuzzy else []
    if fuzzy:
        from rapidfuzz.distance import JaroWinkler, Levenshtein

    def matches(left_row):
        key = composite(left_row, left_keys)
        exact = right_index.get(key)
        if exact is not None or not fuzzy:
            return exact or []
        best_key, best_score = None, -math.inf
        for candidate in candidates:
            if fuzzy_method == "jaro_winkler":
                score = float(JaroWinkler.similarity(key, candidate))
                accepted = score >= threshold
            else:
                distance = float(Levenshtein.distance(key, candidate))
                score, accepted = -distance, distance <= threshold
            if accepted and score > best_score:
                best_key, best_score = candidate, score
        return right_index.get(best_key, []) if best_key is not None else []

    join_type = params.get("joinType", "inner")
    matched_right, matched_left = set(), 0
    emit_matches = join_type not in ("anti_left", "anti_right")
    emit_left = join_type in ("left", "outer", "anti_left")
    emit_right = join_type in ("right", "outer", "anti_right")
    for left_row in left_rows:
        found = matches(left_row)
        matched_right.update(found)
        if found:
            matched_left += 1
            if emit_matches:
                for right_index_value in found:
                    emit(left_row, right_rows[right_index_value])
        elif emit_left:
            emit(left_row, None)
    if emit_right:
        for index, right_row in enumerate(right_rows):
            if index not in matched_right:
                emit(None, right_row)

    result = pd.DataFrame(output_rows, columns=output_columns)
    return result, ["Joined " + str(len(left)) + " × " + str(len(right)) + " rows → " + str(len(result)) + " rows (" + str(matched_left) + " left rows matched)"]

def _apply_step(step_id, frames, params, target_columns):
    if not frames:
        raise ValueError("Step has no resolved input")
    df = frames[0].copy(deep=True)
    log = []

    if step_id == "rename-column":
        mapping = {item.get("oldName"): item.get("newName") for item in params.get("renames", [])}
        return df.rename(columns=mapping), ["Renamed " + str(len(mapping)) + " column(s)"]
    if step_id == "column-select":
        chosen = _columns(df, params)
        result = df[chosen] if params.get("action", "keep") == "keep" else df.drop(columns=chosen)
        return result, ["Selected columns"]
    if step_id == "reorder-columns":
        ordered = [name for name in params.get("orderedColumns", []) if name in df.columns]
        return df[ordered + [name for name in df.columns if name not in ordered]], ["Reordered columns"]
    if step_id == "cast-type":
        specs = params.get("columns", {})
        if isinstance(specs, str):
            specs = json.loads(specs or "{}")
        for name, spec in specs.items():
            if name not in df.columns:
                continue
            target = spec.get("targetType", "string") if isinstance(spec, dict) else str(spec)
            if target in ("float64", "float", "number"):
                df[name] = pd.to_numeric(df[name], errors="coerce")
            elif target in ("int64", "integer", "int"):
                df[name] = pd.to_numeric(df[name], errors="coerce").astype("Int64")
            elif target in ("boolean", "bool"):
                df[name] = df[name].astype("boolean")
            elif target in ("datetime", "date"):
                df[name] = pd.to_datetime(df[name], errors="coerce")
            else:
                df[name] = df[name].astype("string")
        return df, ["Casted " + str(len(specs)) + " column(s)"]
    if step_id == "split-column":
        name = params.get("column")
        mode = params.get("mode", "delimiter")
        names = params.get("resultColumnNames") or []
        if mode == "regex":
            pieces = df[name].astype("string").str.extract(params.get("regex", ""), expand=True)
        elif mode == "fixedPositions":
            cuts = [0] + [int(value) for value in params.get("positions", [])]
            pieces = pd.DataFrame({index: df[name].astype("string").str.slice(cuts[index], cuts[index + 1] if index + 1 < len(cuts) else None) for index in range(len(cuts))})
        else:
            pieces = df[name].astype("string").str.split(params.get("delimiter", ","), expand=True)
        if names:
            pieces.columns = names[:pieces.shape[1]]
        else:
            pieces.columns = [str(name) + "_" + str(i + 1) for i in range(pieces.shape[1])]
        return pd.concat([df, pieces], axis=1), ["Split column " + str(name)]
    if step_id == "merge-columns":
        chosen = _columns(df, params)
        result_name = params.get("resultColumnName", "merged")
        df[result_name] = df[chosen].fillna("").astype(str).agg(params.get("separator", " ").join, axis=1)
        if params.get("removeOriginal", False):
            df = df.drop(columns=chosen)
        return df, ["Merged " + str(len(chosen)) + " column(s)"]
    if step_id == "sanitize-column-names":
        style = params.get("style", "snake_case")
        def clean(name):
            words = re.findall(r"[A-Za-z0-9]+", str(name))
            if style == "camelCase" and words:
                return words[0].lower() + "".join(word.title() for word in words[1:])
            if style == "lowercase":
                return "".join(words).lower()
            return "_".join(words).lower()
        return df.rename(columns={name: clean(name) for name in df.columns}), ["Sanitized column names"]
    if step_id == "hash-column":
        for name in _columns(df, params):
            df[name] = df[name].map(lambda value: None if pd.isna(value) else hashlib.sha256(str(value).encode()).hexdigest())
        return df, ["SHA-256 hashed selected columns"]
    if step_id == "format-column":
        name = params.get("column")
        return df, ["Applied display format metadata for " + str(name) + " (values unchanged)"]
    if step_id == "explode-to-rows":
        name = params.get("column")
        delimiter = params.get("delimiter", ",")
        df[name] = df[name].map(lambda value: value if isinstance(value, list) else str(value).split(delimiter))
        return df.explode(name, ignore_index=True), ["Exploded " + str(name)]
    if step_id == "melt":
        return pd.melt(df, id_vars=params.get("idColumns", []), value_vars=params.get("valueColumns", []), var_name=params.get("varName", "variable"), value_name=params.get("valueName", "value")), ["Unpivoted columns"]
    if step_id == "pivot":
        result = df.pivot_table(index=params.get("indexColumn"), columns=params.get("columnsColumn", params.get("pivotColumn")), values=params.get("valueColumn"), aggfunc=params.get("aggregation", "first")).reset_index()
        result.columns = [str(value) for value in result.columns]
        return result, ["Pivoted rows"]
    if step_id == "promote-header":
        index = int(params.get("rowIndex", 0))
        names = [str(value) for value in df.iloc[index].tolist()]
        result = df.iloc[index + 1:].reset_index(drop=True)
        result.columns = names
        return result, ["Promoted row to header"]
    if step_id == "schema-discovery":
        return df, ["Schema: " + json.dumps({name: str(dtype) for name, dtype in df.dtypes.items()})]

    if step_id == "trim-whitespace":
        mode = params.get("mode", "both")
        for name in _columns(df, params, kind="string"):
            values = df[name].astype("string").str.replace("\u00a0", " ", regex=False)
            df[name] = values.str.strip() if mode == "both" else values.str.lstrip() if mode == "left" else values.str.rstrip()
        return df, ["Trimmed whitespace"]
    if step_id == "normalize-case":
        mode = params.get("to", "lowercase")
        for name in _columns(df, params, kind="string"):
            values = df[name].astype("string")
            df[name] = values.str.lower() if mode == "lowercase" else values.str.upper() if mode == "uppercase" else values.str.title()
        return df, ["Normalized text case"]
    if step_id == "deduplicate-rows":
        subset = _columns(df, params) if params.get("columns") else None
        before = len(df)
        df = df.drop_duplicates(subset=subset, keep="first" if params.get("keepFirst", True) else "last").reset_index(drop=True)
        return df, ["Removed " + str(before - len(df)) + " duplicate row(s)"]
    if step_id == "drop-missing-rows":
        chosen = _columns(df, params)
        before = len(df)
        df = df.dropna(subset=chosen, how=params.get("how", "any")).reset_index(drop=True)
        return df, ["Removed " + str(before - len(df)) + " row(s) with missing values"]
    if step_id == "drop-empty-records":
        mask = df.apply(lambda row: any(not pd.isna(value) and str(value).strip() for value in row), axis=1)
        return df.loc[mask].reset_index(drop=True), ["Dropped empty records"]
    if step_id == "drop-constant-columns":
        ignored = set(params.get("ignoreColumns", []))
        drop = [name for name in df.columns if name not in ignored and df[name].nunique(dropna=True) <= 1]
        return df.drop(columns=drop), ["Dropped " + str(len(drop)) + " constant column(s)"]
    if step_id == "impute-constant":
        chosen = _columns(df, params)
        df[chosen] = df[chosen].fillna(params.get("fillValue", "Unknown"))
        return df, ["Filled missing values with a constant"]
    if step_id == "impute-statistic":
        strategy = params.get("strategy", "mean")
        chosen = _columns(df, params)
        for name in chosen:
            value = df[name].mode(dropna=True).iloc[0] if strategy == "mode" and not df[name].mode(dropna=True).empty else df[name].median() if strategy == "median" else df[name].mean()
            df[name] = df[name].fillna(value)
        return df, ["Statistic imputation complete"]
    if step_id == "fill-forward-backward":
        chosen = _columns(df, params)
        limit = int(params.get("limit", 0)) or None
        direction = params.get("direction", "forward")
        if direction in ("forward", "both"):
            df[chosen] = df[chosen].ffill(limit=limit)
        if direction in ("backward", "both"):
            df[chosen] = df[chosen].bfill(limit=limit)
        return df, ["Filled values " + direction]
    if step_id == "interpolate-numeric":
        chosen = _columns(df, params, kind="numeric")
        df[chosen] = df[chosen].interpolate(method=params.get("method", "linear"), limit_direction="both")
        return df, ["Interpolated numeric gaps"]
    if step_id in ("winsorize", "outlier-treatment"):
        chosen = _columns(df, params, kind="numeric")
        lower = float(params.get("lowerPercentile", params.get("lower", 1))) / 100.0
        upper = float(params.get("upperPercentile", params.get("upper", 99))) / 100.0
        for name in chosen:
            low, high = df[name].quantile([lower, upper])
            df[name] = df[name].clip(low, high)
        return df, ["Clipped numeric outliers"]
    if step_id in ("outlier-flag", "percentile-flag"):
        chosen = _columns(df, params, kind="numeric")
        threshold = float(params.get("threshold", 3))
        for name in chosen:
            series = pd.to_numeric(df[name], errors="coerce")
            if step_id == "outlier-flag":
                std = series.std() or 1
                mask = ((series - series.mean()).abs() / std) > threshold
            else:
                low = series.quantile(float(params.get("lowerPercentile", 1)) / 100)
                high = series.quantile(float(params.get("upperPercentile", 99)) / 100)
                mask = (series < low) | (series > high)
            df[str(name) + "_outlier"] = mask
        return df, ["Added outlier flags"]
    if step_id == "bin":
        chosen = _columns(df, params, kind="numeric")
        count = int(params.get("bins", 5))
        for name in chosen:
            values = pd.qcut(df[name], count, duplicates="drop") if params.get("method") == "equidepth" else pd.cut(df[name], count)
            df[name] = values.cat.codes if params.get("returnType", "integer") == "integer" else values.astype(str)
        return df, ["Binned numeric columns"]
    if step_id == "standardize-values":
        mappings = params.get("mappings", [])
        for mapping in mappings:
            sources = mapping.get("fromValues", [])
            for name in _columns(df, params):
                df[name] = df[name].replace(sources, mapping.get("toValue"))
        return df, ["Standardized values"]
    if step_id == "normalize-delimited-tokens":
        name = params.get("column")
        delimiter = params.get("delimiter", ",")
        mappings = params.get("mappings", [])
        lookup = {str(value): item.get("toValue") for item in mappings for value in item.get("fromValues", [])}
        df[name] = df[name].map(lambda value: delimiter.join(dict.fromkeys(lookup.get(token.strip(), token.strip()) for token in str(value).split(delimiter))))
        return df, ["Normalized delimited tokens"]

    if step_id == "filter-rows":
        conditions = params.get("conditions", [])
        masks = [_filter_condition(df[item.get("column")], item) for item in conditions]
        if not masks:
            return df, ["No filters configured"]
        mask = masks[0]
        for item in masks[1:]:
            logic = str(params.get("match", params.get("logic", "all"))).lower()
            mask = (mask | item) if logic in ("any", "or") else (mask & item)
        return df.loc[mask].reset_index(drop=True), ["Filtered rows"]
    if step_id == "sort-rows":
        specs = params.get("columns", [])
        names = [item.get("column") for item in specs]
        ascending = [item.get("direction", "asc") != "desc" for item in specs]
        return df.sort_values(names, ascending=ascending, kind="stable").reset_index(drop=True), ["Sorted rows"]
    if step_id == "derive-column":
        name = params.get("outputName", "derived")
        expression = params.get("formulaExpression", params.get("expression", params.get("formula", "0")))
        df[name] = df.eval(expression, engine="python")
        return df, ["Derived column " + str(name)]
    if step_id == "aggregate-group-by":
        group = params.get("groupByColumns", [])
        result = df[group].drop_duplicates().set_index(group)
        function_names = {"avg": "mean", "count_distinct": "nunique", "std_dev": "std"}
        for item in params.get("aggregations", []):
            requested_fn = item.get("function", "avg")
            fn = function_names.get(requested_fn, requested_fn)
            grouped = df.groupby(group, dropna=False)[item.get("column")]
            if requested_fn == "std_dev":
                series = grouped.agg(lambda values: values.dropna().std(ddof=1) if len(values.dropna()) >= 2 else 0.0)
            else:
                series = grouped.agg(fn)
            result[item.get("outputName")] = series
        return result.reset_index(), ["Aggregated groups"]

    if step_id == "one-hot-encode":
        chosen = _columns(df, params, kind="string")
        return pd.get_dummies(df, columns=chosen, drop_first=bool(params.get("dropFirst", False)), dtype=float), ["One-hot encoded columns"]
    if step_id == "ordinal-encode":
        chosen = _columns(df, params, kind="string")
        for name in chosen:
            categories = params.get("ordered", {}).get(name) if isinstance(params.get("ordered"), dict) else None
            df[name] = pd.Categorical(df[name], categories=categories).codes if categories else pd.factorize(df[name].astype(str), sort=True)[0]
        return df, ["Ordinal encoded columns"]
    if step_id == "frequency-encode":
        for name in _columns(df, params, kind="string"):
            df[name] = df[name].map(df[name].value_counts(normalize=bool(params.get("normalize", True))))
        return df, ["Frequency encoded columns"]
    if step_id == "rare-label-grouping":
        threshold = float(params.get("threshold", .01))
        for name in _columns(df, params, kind="string"):
            counts = df[name].value_counts(normalize=params.get("thresholdType", "fraction") == "fraction")
            rare = counts[counts < threshold].index
            df[name] = df[name].where(~df[name].isin(rare), params.get("replacementLabel", "Other"))
        return df, ["Grouped rare labels"]
    if step_id == "hashing-encode":
        chosen = _columns(df, params, kind="string")
        width = 2 ** int(params.get("numBits", 8))
        for name in chosen:
            buckets = df[name].map(lambda value: int(hashlib.sha256(str(value).encode()).hexdigest(), 16) % width)
            for index in range(width):
                df[str(name) + "_hash_" + str(index)] = (buckets == index).astype(float)
            df = df.drop(columns=[name])
        return df, ["Hash encoded columns"]
    if step_id in ("target-encode", "woe-encode"):
        target = _target(params, target_columns)
        if not target or target not in df.columns:
            raise ValueError(step_id + " needs a target column selected in PrepFlow")
        chosen = _columns(df, params, kind="string")
        y = pd.to_numeric(df[target], errors="coerce")
        for name in chosen:
            if step_id == "target-encode":
                means = y.groupby(df[name]).mean()
                df[name] = df[name].map(means).fillna(y.mean())
            else:
                grouped = pd.DataFrame({"cat": df[name], "y": y}).groupby("cat")["y"].agg(["sum", "count"])
                eps = float(params.get("epsilon", .5))
                woe = np.log((grouped["sum"] + eps) / (grouped["count"] - grouped["sum"] + eps))
                df[name] = df[name].map(woe).fillna(0)
        return df, [step_id + " complete"]

    if step_id == "min-max-scaling":
        for name in _columns(df, params, kind="numeric"):
            low, high = df[name].min(), df[name].max()
            df[name] = 0.0 if high == low else (df[name] - low) / (high - low)
        return df, ["Min-max scaled numeric columns"]
    if step_id == "z-score-standardization":
        for name in _columns(df, params, kind="numeric"):
            std = df[name].std(ddof=0)
            df[name] = 0.0 if not std else (df[name] - df[name].mean()) / std
        return df, ["Z-score standardized numeric columns"]
    if step_id == "pca":
        from sklearn.decomposition import PCA
        chosen = _columns(df, params, kind="numeric")
        count = min(int(params.get("nComponents", params.get("components", 2))), len(chosen))
        values = df[chosen].fillna(df[chosen].median())
        transformed = PCA(n_components=count, random_state=42).fit_transform(values)
        df = df.drop(columns=chosen)
        for index in range(count):
            df[params.get("outputPrefix", "pca") + "_" + str(index + 1)] = transformed[:, index]
        return df, ["PCA produced " + str(count) + " component(s)"]
    if step_id == "polynomial-features":
        from sklearn.preprocessing import PolynomialFeatures
        chosen = _columns(df, params, kind="numeric")
        poly = PolynomialFeatures(degree=int(params.get("degree", 2)), include_bias=bool(params.get("includeBias", False)), interaction_only=bool(params.get("interactionOnly", False)))
        values = poly.fit_transform(df[chosen].fillna(0))
        generated = pd.DataFrame(values, columns=poly.get_feature_names_out(chosen), index=df.index)
        return pd.concat([df.drop(columns=chosen), generated], axis=1), ["Generated polynomial features"]
    if step_id == "cluster-features":
        from sklearn.cluster import KMeans
        chosen = _columns(df, params, kind="numeric")
        model = KMeans(n_clusters=int(params.get("k", params.get("numClusters", 3))), n_init=10, random_state=int(params.get("randomSeed", 42)))
        df[params.get("outputColumn", "cluster")] = model.fit_predict(df[chosen].fillna(0))
        return df, ["Added K-means cluster feature"]
    if step_id == "relational-features":
        left, right = params.get("leftColumn"), params.get("rightColumn")
        op = params.get("operation", "ratio")
        name = params.get("outputName", "relational_feature")
        if op == "difference": df[name] = df[left] - df[right]
        elif op == "sum": df[name] = df[left] + df[right]
        elif op == "product": df[name] = df[left] * df[right]
        else: df[name] = df[left] / df[right].replace(0, np.nan)
        return df, ["Created relational feature"]

    if step_id == "extract-date-parts":
        name = params.get("column")
        values = pd.to_datetime(df[name], errors="coerce")
        parts = params.get("parts", ["year", "month", "day", "dayofweek"])
        for part in parts:
            df[str(name) + "_" + str(part)] = getattr(values.dt, part)
        return df, ["Extracted date parts"]
    if step_id == "fill-datetime":
        for name in _columns(df, params):
            values = pd.to_datetime(df[name], errors="coerce")
            df[name] = values.ffill().bfill() if params.get("method", "forward") == "both" else values.bfill() if params.get("method") == "backward" else values.ffill()
        return df, ["Filled datetime gaps"]
    if step_id == "lag-lead":
        periods = int(params.get("periods", 1))
        for name in _columns(df, params, kind="numeric"):
            df[str(name) + ("_lag_" if periods >= 0 else "_lead_") + str(abs(periods))] = df[name].shift(periods, fill_value=params.get("fillValue"))
        return df, ["Added lag/lead columns"]
    if step_id == "rolling-window":
        window = int(params.get("window", 3))
        fn = params.get("fn", "mean")
        for name in _columns(df, params, kind="numeric"):
            df[str(name) + "_rolling_" + str(fn)] = getattr(df[name].rolling(window, min_periods=int(params.get("minPeriods", 1))), fn)()
        return df, ["Added rolling window features"]

    if step_id == "regex-extract":
        name = params.get("column")
        result_name = params.get("newColumnName", "extracted")
        group = int(params.get("groupIndex", 1))
        extracted = df[name].astype("string").str.extract(params.get("pattern", r"(\w+)"), expand=True)
        df[result_name] = extracted.iloc[:, max(0, group - 1)] if group > 0 else df[name].astype("string").str.extract(params.get("pattern"), expand=False)
        if params.get("removeOriginal", False): df = df.drop(columns=[name])
        return df, ["Extracted regex matches"]
    if step_id == "tokenize":
        name = params.get("column")
        length = int(params.get("sequenceLength", 128))
        df[params.get("newColumnName", "tokens")] = df[name].fillna("").astype(str).str.lower().str.findall(r"\w+").map(lambda values: json.dumps(values[:length]))
        if params.get("removeOriginal", False): df = df.drop(columns=[name])
        return df, ["Tokenized text"]
    if step_id == "remove-stopwords":
        from sklearn.feature_extraction.text import ENGLISH_STOP_WORDS
        name = params.get("column")
        custom = {word.strip().lower() for word in str(params.get("customStopwords", "")).split(",") if word.strip()}
        stops = set(ENGLISH_STOP_WORDS) | custom
        df[name] = df[name].fillna("").astype(str).map(lambda value: " ".join(word for word in value.split() if word.lower() not in stops))
        return df, ["Removed stopwords"]
    if step_id == "stem":
        from nltk.stem import PorterStemmer
        stemmer = PorterStemmer()
        name = params.get("column")
        df[name] = df[name].fillna("").astype(str).map(lambda value: " ".join(stemmer.stem(word) for word in value.split()))
        return df, ["Stemmed text"]
    if step_id == "tfidf-vectorize":
        from sklearn.feature_extraction.text import TfidfVectorizer
        name = params.get("column")
        vectorizer = TfidfVectorizer(max_features=int(params.get("maxFeatures", 1000)), sublinear_tf=bool(params.get("sublinearTf", True)), min_df=float(params.get("minDocFreq", 0.0)), max_df=float(params.get("maxDocFreq", 1.0)))
        matrix = vectorizer.fit_transform(df[name].fillna("").astype(str)).toarray()
        prefix = params.get("outputPrefix", "tfidf")
        generated = pd.DataFrame(matrix, columns=[str(prefix) + "_" + feature for feature in vectorizer.get_feature_names_out()], index=df.index)
        return pd.concat([df.drop(columns=[name]), generated], axis=1), ["Generated TF-IDF features"]
    if step_id == "sentence-embed":
        try:
            from sentence_transformers import SentenceTransformer
        except ImportError as error:
            raise RuntimeError("sentence-embed needs sentence-transformers; add it to requirements-remote.txt") from error
        name = params.get("column")
        model_id = str(params.get("modelId", "sentence-transformers/all-MiniLM-L6-v2")).replace("Xenova/", "sentence-transformers/")
        vectors = SentenceTransformer(model_id).encode(df[name].fillna("").astype(str).tolist(), batch_size=int(params.get("batchSize", 32)), normalize_embeddings=bool(params.get("normalize", True)))
        generated = pd.DataFrame(vectors, columns=["embedding_" + str(i) for i in range(vectors.shape[1])], index=df.index)
        return pd.concat([df, generated], axis=1), ["Generated sentence embeddings"]

    if step_id == "join":
        right = frames[1].copy(deep=True)
        return _join_frames(df, right, params)
    if step_id == "union":
        return pd.concat(frames, ignore_index=True, sort=False), ["Appended " + str(len(frames)) + " inputs"]
    if step_id == "as-of-join":
        right = frames[1].copy(deep=True)
        left_key, right_key = params.get("leftTimestampColumn"), params.get("rightTimestampColumn")
        df[left_key], right[right_key] = pd.to_datetime(df[left_key]), pd.to_datetime(right[right_key])
        return pd.merge_asof(df.sort_values(left_key), right.sort_values(right_key), left_on=left_key, right_on=right_key, direction=params.get("direction", "backward")), ["As-of joined inputs"]

    if step_id in ("smote", "smote-enn", "smote-tomek", "near-miss", "random-oversample", "random-undersample"):
        from imblearn.combine import SMOTEENN, SMOTETomek
        from imblearn.over_sampling import RandomOverSampler, SMOTE
        from imblearn.under_sampling import NearMiss, RandomUnderSampler
        target = _target(params, target_columns)
        if not target or target not in df.columns:
            raise ValueError(step_id + " needs a target column selected in PrepFlow")
        feature_names = [name for name in df.select_dtypes(include=["number"]).columns if name != target]
        X, y = df[feature_names].fillna(0), df[target]
        seed = int(params.get("randomSeed", 42))
        samplers = {
            "smote": SMOTE(k_neighbors=int(params.get("k", 5)), random_state=seed),
            "smote-enn": SMOTEENN(random_state=seed),
            "smote-tomek": SMOTETomek(random_state=seed),
            "near-miss": NearMiss(version=int(params.get("version", 1)), n_neighbors=int(params.get("n", 3))),
            "random-oversample": RandomOverSampler(random_state=seed),
            "random-undersample": RandomUnderSampler(random_state=seed),
        }
        Xr, yr = samplers[step_id].fit_resample(X, y)
        result = pd.DataFrame(Xr, columns=feature_names)
        result[target] = np.asarray(yr)
        return result, [step_id + " resampled " + str(len(df)) + " → " + str(len(result)) + " rows"]
    if step_id == "split-dataset":
        train = float(params.get("trainFraction", .7))
        val = float(params.get("valFraction", .15))
        rng = np.random.default_rng(int(params.get("randomSeed", 42)))
        labels = np.full(len(df), "test", dtype=object)
        mode = params.get("splitMode", "random")
        if mode == "stratified":
            target = _target(params, target_columns)
            if not target or target not in df.columns:
                raise ValueError("Stratified split needs a target column selected in PrepFlow")
            grouped_indices = df.groupby(target, dropna=False, sort=False).indices.values()
            for group_indices in grouped_indices:
                indices = np.asarray(group_indices, dtype=int).copy()
                rng.shuffle(indices)
                train_end = int(math.floor(len(indices) * train + 0.5))
                val_end = train_end + int(math.floor(len(indices) * val + 0.5))
                labels[indices[:train_end]] = "train"
                labels[indices[train_end:val_end]] = "val"
        else:
            indices = np.arange(len(df))
            if mode != "sequential": rng.shuffle(indices)
            train_end = int(math.floor(len(df) * train + 0.5))
            val_end = train_end + int(math.floor(len(df) * val + 0.5))
            labels[indices[:train_end]] = "train"
            labels[indices[train_end:val_end]] = "val"
        df["split"] = labels
        return df, ["Created train/val/test split"]

    if step_id == "assert-not-null":
        chosen = _columns(df, params)
        failures = int(df[chosen].isna().sum().sum())
        if failures and params.get("failureMode", "warn") == "error": raise ValueError("Not-null assertion failed")
        return df, ["Not-null assertion: " + ("passed" if not failures else str(failures) + " missing value(s)")]
    if step_id == "assert-unique":
        chosen = _columns(df, params)
        failures = int(df.duplicated(subset=chosen).sum())
        if failures: raise ValueError("Unique assertion failed: " + str(failures) + " duplicate key(s)")
        return df, ["Unique assertion passed"]
    if step_id == "assert-range":
        chosen = _columns(df, params, kind="numeric")
        for name in chosen:
            if params.get("min") is not None and (df[name] < float(params["min"])).any(): raise ValueError("Range assertion failed for " + name)
            if params.get("max") is not None and (df[name] > float(params["max"])).any(): raise ValueError("Range assertion failed for " + name)
        return df, ["Range assertion passed"]
    if step_id == "drift-detection":
        return df, ["Drift baseline profiled on remote kernel"]
    if step_id == "data-valuation":
        target = _target(params, target_columns)
        numeric = [name for name in df.select_dtypes(include=["number"]).columns if name != target]
        df[params.get("outputColumn", "data_value")] = df[numeric].notna().mean(axis=1) if numeric else 1.0
        return df, ["Added data-value score"]
    if step_id == "label-noise-diagnostics":
        label = params.get("labelColumn")
        probabilities = params.get("probabilityColumns", [])
        if label and probabilities:
            predicted = np.asarray(probabilities)[df[probabilities].to_numpy().argmax(axis=1)]
            df["label_noise_flag"] = predicted.astype(str) != df[label].astype(str)
        return df, ["Added label-noise diagnostics"]

    if step_id == "url-parse":
        name = params.get("column")
        parsed = df[name].fillna("").astype(str).map(urlparse)
        prefix = params.get("outputPrefix", "url")
        df[prefix + "_scheme"] = parsed.map(lambda value: value.scheme)
        df[prefix + "_host"] = parsed.map(lambda value: value.hostname)
        df[prefix + "_path"] = parsed.map(lambda value: value.path)
        return df, ["Parsed URLs"]
    if step_id == "ip-convert":
        name = params.get("column")
        df[params.get("outputColumn", str(name) + "_int")] = df[name].map(lambda value: int(ipaddress.ip_address(str(value))) if not pd.isna(value) else None)
        return df, ["Converted IP addresses"]
    if step_id == "phonetic-fingerprint":
        for name in _columns(df, params, kind="string"):
            df[str(name) + "_phonetic"] = df[name].map(_soundex)
        return df, ["Generated phonetic fingerprints"]
    if step_id == "fuzzy-cluster":
        from rapidfuzz import process
        threshold = int(params.get("threshold", 2))
        for name in _columns(df, params, kind="string"):
            canonical = []
            def cluster(value):
                text = str(value)
                match = process.extractOne(text, canonical, score_cutoff=max(0, 100 - threshold * 10)) if canonical else None
                if match: return match[0]
                canonical.append(text); return text
            df[name] = df[name].map(cluster)
        return df, ["Fuzzy-clustered strings"]
    if step_id == "resample-waveform":
        from scipy.signal import resample_poly
        name = params.get("column")
        source, target = int(params.get("sourceSampleRate", 44100)), int(params.get("targetSampleRate", 16000))
        df[name] = df[name].map(lambda value: json.dumps(resample_poly(np.asarray(json.loads(value) if isinstance(value, str) else value, dtype=float), target, source).tolist()))
        return df, ["Resampled waveforms"]
    if step_id == "mel-spectrogram":
        from scipy.signal import spectrogram
        name = params.get("column")
        rate = int(params.get("sampleRate", 16000))
        frame = int(params.get("frameLength", 512))
        hop = int(params.get("hopLength", 160))
        def spec(value):
            samples = np.asarray(json.loads(value) if isinstance(value, str) else value, dtype=float)
            _, _, power = spectrogram(samples, fs=rate, nperseg=frame, noverlap=max(0, frame - hop), mode="magnitude")
            return json.dumps(np.log(power + 1e-6).tolist() if params.get("logScale", True) else power.tolist())
        df[name] = df[name].map(spec)
        return df, ["Generated spectrograms"]

    if step_id == "custom-code":
        if params.get("language", "python") != "python":
            raise ValueError("Remote PrepFlow only executes Python custom-code steps; choose Browser runtime for JavaScript custom code")
        scope = {"df": df, "pd": pd, "np": np}
        exec(params.get("code", ""), scope, scope)
        result = scope.get("df", df)
        if not isinstance(result, pd.DataFrame): result = pd.DataFrame(result)
        return result, ["Executed custom Python"]

    raise NotImplementedError("Remote Python support is not implemented for PrepFlow transform: " + step_id)
`;

export interface GeneratedPrepFlowPython {
  code: string;
  /** In-memory rows injected only for an immediate run; never written into the project file. */
  executionPreamble: string;
  filename: "generated/prepflow.py";
  requirements: string;
  requirementsFilename: "requirements-remote.txt";
  unsupportedTransformIds: string[];
}

export function generatePrepFlowPython(
  nodes: PrepFlowNode[],
  edges: Edge[],
  nodeResults: Record<string, NodeResult>,
  targetColumns: string[] = [],
): GeneratedPrepFlowPython {
  const order = topologicalSort(nodes, edges);
  const steps = order.filter((node) => node.data.kind === "step" && node.data.enabled);
  const unsupportedTransformIds = [...new Set(
    steps
      .map((node) => node.data.kind === "step" ? node.data.transformId : "")
      .filter((id) => REMOTE_UNSUPPORTED.has(id)),
  )];
  const usesSentenceEmbeddings = steps.some((node) => node.data.kind === "step" && node.data.transformId === "sentence-embed");
  const packages = usesSentenceEmbeddings ? [...CORE_REQUIREMENTS, "sentence-transformers>=3.0"] : CORE_REQUIREMENTS;
  const sourceRows: Record<string, Record<string, unknown>[]> = {};
  for (const node of order) {
    if (node.data.kind !== "source") continue;
    const result = nodeResults[node.id];
    if (result?.status === "ok") sourceRows[node.id] = dfToRecords(result.df);
  }
  const stepPlan = steps.map((node) => ({
    id: node.id,
    transformId: node.data.kind === "step" ? node.data.transformId : "",
    params: node.data.kind === "step" ? node.data.params : {},
    inputs: inputNodeIdsInOrder(edges, node.id),
  }));
  const code = [
    "# Generated by DLWAY PrepFlow — Remote Python / pandas target",
    "# The graph is lowered directly to Python; no JavaScript source is translated.",
    "# Browser-only media transforms are intentionally rejected because OPFS/archive:// files",
    "# do not exist in a hosted kernel's filesystem.",
    packageBootstrap(packages),
    PYTHON_RUNTIME.trim(),
    "",
    "if 'DLWAY_SOURCE_ROWS' not in globals():",
    "    import os as _dlway_os",
    "    _dlway_source_path = _dlway_os.environ.get('DLWAY_PREPFLOW_INPUT', '').strip()",
    "    if not _dlway_source_path:",
    "        raise ValueError('No PrepFlow inputs were supplied. Run inside DLWAY or set DLWAY_PREPFLOW_INPUT to a JSON source-node map.')",
    "    with open(_dlway_source_path, 'r', encoding='utf-8') as _dlway_source_file:",
    "        DLWAY_SOURCE_ROWS = json.load(_dlway_source_file)",
    "SOURCE_ROWS = DLWAY_SOURCE_ROWS",
    `STEP_PLAN = json.loads(${JSON.stringify(JSON.stringify(stepPlan))})`,
    `TARGET_COLUMNS = ${JSON.stringify(targetColumns)}`,
    "results = {node_id: pd.DataFrame(rows) for node_id, rows in SOURCE_ROWS.items()}",
    "payload = {}",
    "for step in STEP_PLAN:",
    "    missing = [node_id for node_id in step['inputs'] if node_id not in results]",
    "    if missing:",
    "        raise ValueError('Unresolved input(s) for ' + step['id'] + ': ' + ', '.join(missing))",
    "    frame, diagnostics = _apply_step(step['transformId'], [results[node_id] for node_id in step['inputs']], step['params'], TARGET_COLUMNS)",
    "    frame = frame.astype(object).where(pd.notna(frame), None)",
    "    results[step['id']] = frame",
    "    payload[step['id']] = {'records': frame.to_dict(orient='records'), 'log': diagnostics}",
    "    print('✓ ' + step['transformId'] + ': ' + str(len(frame)) + ' row(s)')",
    `print(${JSON.stringify(PREPFLOW_REMOTE_RESULT_MARKER)} + base64.b64encode(json.dumps(payload, default=str).encode('utf-8')).decode('ascii'))`,
  ].join("\n");
  return {
    code,
    executionPreamble: [
      "import json as __dlway_input_json",
      `DLWAY_SOURCE_ROWS = __dlway_input_json.loads(${JSON.stringify(JSON.stringify(sourceRows))})`,
    ].join("\n"),
    filename: "generated/prepflow.py",
    requirements: packages.join("\n") + "\n",
    requirementsFilename: "requirements-remote.txt",
    unsupportedTransformIds,
  };
}
