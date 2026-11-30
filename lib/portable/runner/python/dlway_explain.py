"""Explanations of a finished run, made with Captum (train.py --explain N), in the record format the Web Studio shows: for a table, Kernel SHAP of N held-out rows against
the mean training row; for pictures, integrated gradients (from black, 50 steps) and Grad-CAM of N held-out pictures, about the class the model answered.

Written to <run>/explanations.json. Needs `pip install captum`; without it the run is kept and a warning says so. An explanation never fails a run.
"""
import math

IG_STEPS = 50
MAX_TABLE_ROWS = 200
MAX_PICTURES = 24


def _number(value):
    value = float(value)
    return value if math.isfinite(value) else 0.0


def _answers(output):
    """The model's output as one chance per class, for each row: a single sigmoid unit is the chance of the second class."""
    import torch

    if output.dim() == 1:
        output = output.unsqueeze(1)
    if output.shape[1] == 1:
        return torch.cat([1 - output, output], dim=1)
    return output


def explain_table(model, ir, x_train, x_rows, sources, device, count):
    """Kernel SHAP of up to `count` rows against the mean training row, as a ShapExplanation the Studio reads."""
    import numpy as np
    import torch
    from captum.attr import KernelShap

    data = ir["data"]
    regression = data["task"] == "regression"
    rows = np.asarray(x_rows[: min(count, MAX_TABLE_ROWS)], dtype="float32")
    base = torch.from_numpy(np.asarray(x_train, dtype="float32").mean(axis=0, keepdims=True)).to(device)
    columns = rows.shape[1]
    features = [str(f) for f in data["features"]] if isinstance(data["features"], list) and len(data["features"]) == columns else ["feature %d" % (i + 1) for i in range(columns)]
    model.eval()
    with torch.no_grad():
        answered = model(torch.from_numpy(rows).to(device))
    if regression:
        target, label = 0, "the predicted value"
        positive = None
    else:
        chances = _answers(answered)
        # The second class of two; of more, the one answered most often among the rows explained.
        target = 1 if chances.shape[1] == 2 else int(chances.argmax(dim=1).mode().values)
        positive = str(data["classes"][target])
        label = "the chance of %s" % positive

    def value(z):
        out = model(z)
        return out.reshape(-1) if regression else _answers(out)[:, target]

    samples = min(2 * columns + 512, 4096)
    explainer = KernelShap(value)
    explained = []
    with torch.no_grad():
        base_value = _number(value(base)[0])
        for index in range(len(rows)):
            row = torch.from_numpy(rows[index : index + 1]).to(device)
            attribution = explainer.attribute(row, baselines=base, n_samples=samples, perturbations_per_eval=256)
            explained.append(
                {
                    "index": index,
                    "source": int(sources[index]),
                    "values": [_number(v) for v in rows[index]],
                    "shap": [_number(v) for v in attribution.reshape(-1).cpu()],
                    "prediction": _number(value(row)[0]),
                }
            )
    return {
        "method": "kernel-shap",
        "exact": False,
        "target": {"label": label, "scale": "value" if regression else "probability", **({"positiveClass": positive} if positive else {})},
        "features": features,
        "baseValue": base_value,
        "rows": explained,
        "settings": {"rowsExplained": len(explained), "backgroundRows": 1, "samples": samples, "seed": 0, "note": "Kernel SHAP with Captum on the run's PyTorch model, against the mean training row. The values are what the model read."},
    }


def _normalise(values):
    low, high = float(values.min()), float(values.max())
    span = high - low
    return ((values - low) / span if span > 0 else values * 0).tolist()


def _last_convolution(model):
    import torch

    found = None
    for name, module in model.named_modules():
        if isinstance(module, torch.nn.Conv2d):
            found = (name, module)
    return found


def explain_pictures(model, ir, x_rows, sources, device, count):
    """Integrated gradients and Grad-CAM of up to `count` pictures (channels first, 0 to 1), as the Studio's picture explanations."""
    import numpy as np
    import torch
    from captum.attr import IntegratedGradients, LayerAttribution, LayerGradCam

    model.eval()
    conv = _last_convolution(model)
    # Named as the Studio names its layers (L_<canvas node>), so the same layer reads the same on both.
    node = next((op.get("nodeId") or op["id"] for op in ir.get("ops", []) if conv and op.get("id") == conv[0]), conv[0] if conv else None)
    layer = "L_" + "".join(ch if ch.isalnum() or ch == "_" else "_" for ch in node) if node else None
    out = []
    for index in range(min(count, MAX_PICTURES, len(x_rows))):
        x = torch.from_numpy(np.asarray(x_rows[index : index + 1], dtype="float32")).to(device)
        with torch.no_grad():
            chances = _answers(model(x))[0]
        predicted = int(chances.argmax())

        def score(z, chosen=predicted):
            return _answers(model(z))[:, chosen]

        # The class's log-probability is the log of its chance: what the Studio's Grad-CAM looks at.
        def log_score(z, chosen=predicted):
            return torch.log(_answers(model(z))[:, chosen].clamp_min(1e-12))

        maps = {}
        attribution, _ = IntegratedGradients(score).attribute(x, baselines=torch.zeros_like(x), n_steps=IG_STEPS, method="riemann_right", return_convergence_delta=True)
        with torch.no_grad():
            expected = float(score(x)[0] - score(torch.zeros_like(x))[0])
        attributed = float(attribution.sum())
        maps["integrated"] = {
            "map": _normalise(attribution[0].sum(dim=0).abs().cpu()),
            "completenessError": abs(attributed - expected) / abs(expected) if abs(expected) > 1e-9 else None,
            "steps": IG_STEPS,
            "attributed": attributed,
            "expected": expected,
        }
        if conv is None:
            maps["gradcam"] = {"error": "This model has no convolution layer to look at."}
        else:
            cam = LayerGradCam(log_score, conv[1]).attribute(x, relu_attributions=True)
            cam = LayerAttribution.interpolate(cam, x.shape[2:], "bilinear")
            maps["gradcam"] = {"map": _normalise(cam[0, 0].detach().cpu()), "layer": layer}
        out.append(
            {
                "index": index,
                "ref": "run-row-%d" % int(sources[index]),
                "chances": [_number(v) for v in chances.cpu()],
                "predicted": predicted,
                "explained": predicted,
                "pixels": [[[round(float(v), 3) for v in px] for px in row] for row in x[0].permute(1, 2, 0).cpu().tolist()],
                "maps": maps,
            }
        )
    return out


def explain_run(model, ir, x_train, x_rows, sources, device, count):
    """The record explanations.json holds, for a table or for pictures."""
    record = {"format": "dlway-run-explanations", "version": 1, "tabular": None, "images": None}
    if len(x_rows) == 0:
        return record
    sample = x_rows[:1]
    if sample.ndim == 2:
        record["tabular"] = explain_table(model, ir, x_train, x_rows, sources, device, count)
    elif sample.ndim == 4:
        record["images"] = explain_pictures(model, ir, x_rows, sources, device, count)
        record["labels"] = [str(c) for c in ir["data"].get("classes") or []]
    return record
