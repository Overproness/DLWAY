"""Checks the Python runtime against bundles that TensorFlow.js answered.

For every folder under the fixtures directory (written by __tests__/deploy/pythonFixtures.test.ts, one per family of layers) it loads
<folder>/bundle with lib/deploy/python/dlway_runtime.py, runs the bundle's own test cases, and runs the extra inputs in <folder>/extra.json,
whose answers are the numbers TensorFlow.js gave. Every number must be within the bundle's tolerance.

    python scripts/deploy-python-check.py .research-validation/py-fixtures [--backend keras|onnx|both]

Each family is checked twice: its TensorFlow.js files (<folder>/bundle) on Keras, and the same model exported to ONNX (<folder>/bundle-onnx) on ONNX Runtime, against the same numbers.
Exit status 0 when every family agrees, 1 when one does not. Needs numpy; tensorflow-cpu and tf-keras for the Keras bundles, onnxruntime for the ONNX ones (pillow too, for pictures).
"""

from __future__ import annotations

import importlib.util
import json
import math
import sys
from pathlib import Path

PYTHON_DIR = Path(__file__).resolve().parent.parent / "lib" / "deploy" / "python"
RUNTIME = PYTHON_DIR / "dlway_runtime.py"
sys.path.insert(0, str(PYTHON_DIR))  # the runtime imports dlway_prep from beside it


def load_runtime():
    spec = importlib.util.spec_from_file_location("dlway_runtime", RUNTIME)
    module = importlib.util.module_from_spec(spec)
    sys.modules["dlway_runtime"] = module
    spec.loader.exec_module(module)
    return module


def worst_difference(got, expected, absolute, relative):
    """The largest amount by which a number is outside what is allowed, or 0 when all are inside."""
    if len(got) != len(expected):
        return math.inf
    worst = 0.0
    for row_got, row_expected in zip(got, expected):
        if len(row_got) != len(row_expected):
            return math.inf
        for a, b in zip(row_got, row_expected):
            difference = abs(a - b)
            if not (difference <= absolute + relative * abs(b)):
                worst = max(worst, difference)
    return worst


def check_prep(root: Path) -> int:
    """The prep program, run on the rows the real preprocessing was run on (written by __tests__/deploy/prep.test.ts): the same numbers, to 1e-9."""
    path = root / "prep" / "cases.json"
    if not path.exists():
        print(f"No prep cases under {root}.")
        return 0
    import dlway_prep

    failed = 0
    cases = json.loads(path.read_text(encoding="utf-8"))
    for case in cases:
        bad = []
        for index, (row, expected) in enumerate(zip(case["rows"], case["expected"])):
            try:
                got = dlway_prep.run_program(case["program"], row)
            except Exception as error:  # noqa: BLE001 - a row the model cannot read is expected to raise
                if any(v is None for v in expected):
                    continue
                bad.append(f"row {index}: raised {error}")
                continue
            if any(v is None for v in expected):
                bad.append(f"row {index}: should have raised, gave {got}")
                continue
            for name, a, b in zip(case["program"]["output"], got, expected):
                if not abs(a - b) <= 1e-9 + 1e-9 * abs(b):
                    bad.append(f"row {index}, {name}: {a} vs {b}")
        print(f"{'ok  ' if not bad else 'FAIL'} prep: {case['name']} ({len(case['rows'])} rows)")
        for line in bad[:5]:
            print(f"       {line}")
        failed += 1 if bad else 0
    print(f"{len(cases) - failed} of {len(cases)} prep programs give the numbers the real pipeline gave.")
    return failed


def check_tokenizers(root: Path, runtime) -> int:
    """The text tokenization schemes, on the texts PrepFlow's own Text Tokenization step was run on (written by __tests__/deploy/prep.test.ts): the same ids."""
    path = root / "prep" / "tokenizers.json"
    if not path.exists():
        return 0
    failed = 0
    cases = json.loads(path.read_text(encoding="utf-8"))
    for case in cases:
        bad = [f"{text!r}: {runtime.tokenize_with(case['tokenizer'], text, case['maxLength'])} vs {expected}" for text, expected in zip(case["texts"], case["expected"]) if runtime.tokenize_with(case["tokenizer"], text, case["maxLength"]) != expected]
        print(f"{'ok  ' if not bad else 'FAIL'} tokenizer: {case['scheme']} ({len(case['texts'])} texts)")
        for line in bad[:5]:
            print(f"       {line}")
        failed += 1 if bad else 0
    return failed


def main() -> int:
    arguments = [a for a in sys.argv[1:] if not a.startswith("--")]
    backend = "both"
    if "--backend" in sys.argv:
        backend = sys.argv[sys.argv.index("--backend") + 1]
        arguments = [a for a in arguments if a != backend]
    if len(arguments) != 1 or backend not in ("keras", "onnx", "both"):
        print(__doc__)
        return 2
    root = Path(arguments[0])
    runtime = load_runtime()
    jobs = []
    for p in sorted(root.iterdir()):
        if backend in ("keras", "both") and (p / "bundle" / "dlway.json").exists():
            jobs.append((p, "bundle", p.name))
        if backend in ("onnx", "both") and (p / "bundle-onnx" / "dlway.json").exists():
            jobs.append((p, "bundle-onnx", p.name + " (ONNX)"))
    if not jobs:
        print(f"No bundles under {root}.")
        return 2
    failed = 0
    for folder, bundle_folder, name in jobs:
        try:
            model = runtime.load(str(folder / bundle_folder))
            report = model.run_tests()
            extra = json.loads((folder / "extra.json").read_text(encoding="utf-8")) if (folder / "extra.json").exists() else {"cases": []}
            tolerance = {"abs": 1e-3, "rel": 1e-3}
            bad = []
            for index, case in enumerate(extra["cases"]):
                value = case["input"]
                if isinstance(value, dict) and "pixels" in value:
                    value = value["pixels"]
                got = model.predict_raw(value)
                difference = worst_difference(got, case["raw"], tolerance["abs"], tolerance["rel"])
                if difference > 0:
                    bad.append((index, difference))
            ok = not report["failures"] and not bad
            print(f"{'ok  ' if ok else 'FAIL'} {name}: {report['passed']}/{report['total']} test cases, {len(extra['cases']) - len(bad)}/{len(extra['cases'])} extra inputs")
            for failure in report["failures"]:
                print(f"       test case {failure['label']!r}: off by {failure['worstDifference']}  {failure.get('message', '')}")
            for index, difference in bad:
                print(f"       extra input {index}: off by {difference}")
            if not ok:
                failed += 1
        except Exception as error:  # noqa: BLE001 - one family failing must not hide the others
            failed += 1
            print(f"FAIL {name}: {type(error).__name__}: {error}")
    print(f"{len(jobs) - failed} of {len(jobs)} bundles agree with TensorFlow.js.")
    failed += check_prep(root)
    failed += check_tokenizers(root, runtime)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
