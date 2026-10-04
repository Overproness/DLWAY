"""Regenerate the original CC0 Research acceptance PDFs (pip install reportlab)."""
from pathlib import Path
import json
from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor

ROOT = Path(__file__).resolve().parents[1] / "public/samples/research"
ROOT.mkdir(parents=True, exist_ok=True)

def page(pdf, title, lines):
    pdf.setFillColor(HexColor("#132238"))
    pdf.setFont("Helvetica-Bold", 18)
    pdf.drawString(48, 780, title)
    pdf.setFont("Helvetica", 11)
    for index, line in enumerate(lines):
        pdf.drawString(48, 744 - index * 23, line)
    pdf.setFont("Helvetica", 9)
    pdf.drawString(48, 32, "Original synthetic acceptance paper. CC0 1.0. No published scientific result is claimed.")

main = canvas.Canvas(str(ROOT / "acceptance-main.pdf"), pagesize=(612, 828), invariant=1)
main.setTitle("A small reproducible classifier: Research acceptance fixture")
page(main, "A small reproducible classifier", [
    "Authors: DLWAY Research acceptance contributors.",
    "Abstract: Experiment classifier evaluates an MLP on a small tabular dataset.",
    "Architecture: input has four numeric features, layout NC.",
    "Layer hidden is dense with eight units and a bias, receiving input.",
    "Layer activation is ReLU, receiving hidden.",
    "Layer head is dense with three units and a bias, receiving activation.",
    "The output head produces logits for three-class classification.",
    "Training uses Adam, learning rate 0.001, batch size 16 and five epochs.",
    "The random seed is 42. Optimizer epsilon and weight decay are omitted.",
    "Dataset: acceptance-tabular-v1, four numeric columns f0, f1, f2, f3.",
    "Target column: label. Class order: 0, 1, 2.",
    "Use a seeded 60/20/20 train/validation/test split.",
    "Standardization statistics are fitted on the training split only.",
    "Figure 1. Learning curves: training and validation mean loss versus epoch.",
    "Figure 2. Confusion matrix: raw counts on the full held-out test split.",
    "Figure 3. Method comparison: test accuracy as a fraction for this MLP.",
    "A second measured run is required to compare two trained methods.",
    "Figure 4. Ablation: no ablation measurements are supplied; keep it pending.",
])
main.save()
supp = canvas.Canvas(str(ROOT / "acceptance-supplement.pdf"), pagesize=(612, 828), invariant=1)
supp.setTitle("Supplement for classifier")
page(supp, "Classifier supplement", [
    "This supplement belongs to experiment classifier in the primary paper.",
    "Training correction: learning rate 0.002 instead of 0.001.",
    "Both values must remain visible until the reader resolves the conflict.",
    "The hidden dense layer has eight units. Batch size remains 16.",
    "Evaluation uses test accuracy, fraction, with no class averaging.",
    "Figure 2 uses raw counts; row normalization is a reader override.",
])
supp.save()
scan = canvas.Canvas(str(ROOT / "acceptance-textless.pdf"), pagesize=(612, 828), invariant=1)
scan.setFillColor(HexColor("#e5edf5")); scan.rect(48, 200, 516, 500, fill=1, stroke=0)
scan.setStrokeColor(HexColor("#2b5679"))
for y in range(300, 650, 25): scan.line(80, y, 500, y)
scan.save()
gold = {"license": "CC0-1.0", "experimentId": "classifier", "inputShape": [4],
        "operators": ["dense", "relu", "dense"], "units": [8, 3], "omitted": ["epsilon", "weightDecay"],
        "learningRateCandidates": [0.001, 0.002], "classOrder": ["0", "1", "2"],
        "figures": {"Figure 1": "learning_curve", "Figure 2": "confusion_matrix", "Figure 3": "method_comparison", "Figure 4": "ablation"}}
(ROOT / "acceptance-gold.json").write_text(json.dumps(gold, indent=2) + "\n", encoding="utf-8")
rows = [{"f0": (i % 11) / 10, "f1": (i % 7) / 6, "f2": (i % 5) / 4,
         "f3": (i % 13) / 12, "label": str(i % 3)} for i in range(120)]
(ROOT / "acceptance-data.json").write_text(json.dumps(rows, indent=2) + "\n", encoding="utf-8")
(ROOT / "acceptance-data.csv").write_text("f0,f1,f2,f3,label\n" + "\n".join(",".join(str(row[key]) for key in ("f0", "f1", "f2", "f3", "label")) for row in rows) + "\n", encoding="utf-8")
print("Created original CC0 PDFs, gold annotations, and 120 complete dataset rows.")
