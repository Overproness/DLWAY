"""X-ray (what each layer does), measured on a fixed batch of rows after each epoch, in evaluation mode, so it changes neither the training nor the random stream.

The numbers are the ones the Web Studio's browser probe reports, under the same layer names (L_<node id>), so the Studio shows them the same way: per layer the activation's
mean, spread, range, share of zeros and of saturated values, units that are zero for every probe row and a 30-bin histogram; the gradient's norm; the weights' norm and how
far they moved since the last probe. A layer whose activation follows it is measured after that activation. A probe that fails turns X-ray off, and says why.
"""
import math

PROBE_ROWS = 128
BINS = 30
ACTIVATIONS = ("relu", "leaky_relu", "gelu", "silu", "sigmoid", "tanh", "softmax")


def _safe(name):
    return "".join(ch if ch.isalnum() or ch == "_" else "_" for ch in name)


def _finite(value):
    return value if isinstance(value, (int, float)) and math.isfinite(value) else None


class Xray:
    def __init__(self, model, ir, x, y, loss_fn, device):
        import numpy as np
        import torch

        self.off = False
        self.model = model
        self.loss_fn = loss_fn
        count = min(PROBE_ROWS, len(x))
        step = max(1, len(x) // max(count, 1))
        rows = [min(len(x) - 1, i * step) for i in range(count)]
        self.x = torch.from_numpy(np.array(x[rows])).to(device)
        self.y = torch.from_numpy(np.array(y[rows])).to(device)
        self.before = {}
        self.sent_inputs = False
        modules = dict(model.named_children())
        self.layers = []
        for op in ir.get("ops", []):
            module = modules.get(op.get("id"))
            if module is None or not any(True for _ in module.parameters(recurse=False)):
                continue
            node = op.get("nodeId") or op["id"]
            # The activation fused into this layer follows it as an op of its own.
            after = next((o for o in ir.get("ops", []) if o.get("inputs") == [op["id"]] and o.get("kind") in ACTIVATIONS and o.get("nodeId") == op.get("nodeId")), None)
            self.layers.append(("L_" + _safe(node), module, after))

    def _activate(self, value, after):
        import torch
        import torch.nn.functional as F

        if after is None:
            return value
        kind = after["kind"]
        if kind == "relu":
            return F.relu(value)
        if kind == "leaky_relu":
            return F.leaky_relu(value, negative_slope=after.get("params", {}).get("negativeSlope", 0.01))
        if kind == "gelu":
            return F.gelu(value)
        if kind == "silu":
            return F.silu(value)
        if kind == "sigmoid":
            return torch.sigmoid(value)
        if kind == "tanh":
            return torch.tanh(value)
        return F.softmax(value, dim=-1)

    def _stats(self, a, after, convolution):
        import torch

        flat = a.detach().float().flatten()
        low, high = float(flat.min()), float(flat.max())
        kind = after["kind"] if after else None
        saturated = None
        if kind == "tanh":
            saturated = float((flat.abs() > 0.98).float().mean())
        elif kind in ("sigmoid", "softmax"):
            saturated = float(((flat < 0.02) | (flat > 0.98)).float().mean())
        dead = None
        if a.dim() > 1:
            # A unit is a channel for a picture (channels first) and the last axis otherwise.
            axis = 1 if convolution and a.dim() == 4 else a.dim() - 1
            others = [i for i in range(a.dim()) if i != axis]
            dead = float(((a.detach() == 0).float().mean(dim=others) == 1).float().mean())
        histogram = torch.histc(flat.cpu(), bins=BINS, min=low, max=high if high > low else low + 1).tolist()
        return {
            "mean": _finite(float(flat.mean())), "std": _finite(float(flat.std(unbiased=False))), "min": _finite(low), "max": _finite(high),
            "zero": _finite(float((flat == 0).float().mean())), "saturated": saturated, "dead": dead, "histogram": [int(v) for v in histogram],
        }

    def probe(self, epoch, steps=None):
        """A frame for this epoch, or None once X-ray is off. Gradients and training mode are put back as they were."""
        import torch

        if self.off:
            return None
        training = self.model.training
        hooks = []
        try:
            self.model.eval()
            outputs = {}
            for name, module, _after in self.layers:
                hooks.append(module.register_forward_hook(lambda _m, _i, output, _name=name: outputs.__setitem__(_name, output[0] if isinstance(output, tuple) else output)))
            saved = [p.grad for p in self.model.parameters()]
            for p in self.model.parameters():
                p.grad = None
            output = self.model(self.x)
            loss = self.loss_fn(output, self.y)
            loss.backward()
            frame = {"epoch": epoch, "loss": _finite(float(loss.item())), "layers": {}}
            if steps:
                frame["steps"] = steps
            for name, module, after in self.layers:
                if name not in outputs:
                    continue
                kind = type(module).__name__
                entry = {"class": {"Linear": "Dense", "Conv2d": "Conv2D", "BatchNorm1d": "BatchNormalization", "BatchNorm2d": "BatchNormalization"}.get(kind, kind), "act": self._stats(self._activate(outputs[name], after), after, kind.startswith("Conv"))}
                params = list(module.parameters(recurse=False))
                grad = math.sqrt(sum(float((p.grad.detach() ** 2).sum()) for p in params if p.grad is not None))
                weight = math.sqrt(sum(float((p.detach() ** 2).sum()) for p in params))
                moved, was = 0.0, 0.0
                for index, p in enumerate(params):
                    key = (name, index)
                    old = self.before.get(key)
                    if old is not None:
                        moved += float(((p.detach() - old) ** 2).sum())
                        was += float((old ** 2).sum())
                    self.before[key] = p.detach().clone()
                entry["grad"] = _finite(grad)
                entry["weight"] = _finite(weight)
                entry["update"] = math.sqrt(moved) / math.sqrt(was) if was > 0 else None
                frame["layers"][name] = entry
            if not self.sent_inputs and self.x.dim() == 2:
                self.sent_inputs = True
                mean = self.x.float().mean(dim=0).tolist()
                std = self.x.float().std(dim=0, unbiased=False).tolist()
                frame["inputs"] = [{"mean": m, "std": s} for m, s in zip(mean, std)]
            for p, grad in zip(self.model.parameters(), saved):
                p.grad = grad
            return frame
        except Exception as error:  # noqa: BLE001 - X-ray never stops a run
            self.off = True
            return {"epoch": epoch, "disabled": str(error), "layers": {}, "loss": None}
        finally:
            for hook in hooks:
                hook.remove()
            self.model.train(training)
