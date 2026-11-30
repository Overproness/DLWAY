"""A Gradio app for the model in this folder, made by DLWAY.

Run it:   pip install -r requirements.txt
          python app.py

What the model takes and gives is read from dlway.json, and the page's words, controls and examples from app.json, so editing app.json changes the app.
The model runs on ONNX Runtime or on Keras, whichever the bundle holds. When the app starts it runs the bundle's test cases, and shows a failure in place of the interface.
"""

import gradio as gr

import selftest
from dlway_app import App

app = App.load()
model, report = selftest.ready()


def about():
    text = app.tagline
    if app.description and app.block_shown("description"):
        text = (text + "\n\n" if text else "") + app.description
    return text


def read_answer(answered):
    """The model's answers as the components below show them: bars for classes, text for a number, JSON for anything else."""
    shown = []
    for index, result in enumerate(answered.values()):
        view = app.shown(result, index)
        if view["kind"] == "classes":
            shown.append({item["label"]: item["score"] for item in view["top"]})
        elif view["kind"] == "number":
            shown.append(view["text"])
        else:
            shown.append(view["values"])
    return shown if len(shown) > 1 else shown[0]


def output_components():
    parts = []
    for index, output in enumerate(app.signature["outputs"]):
        if output["kind"] in ("classes", "binary"):
            parts.append(gr.Label(num_top_classes=app.spec.get("results", {}).get(output["name"], {}).get("topK", output.get("topK", 5)), label=output["name"]))
        elif output["kind"] == "number":
            parts.append(gr.Textbox(label=output["name"]))
        else:
            parts.append(gr.JSON(label=output["name"]))
    return parts


import json

shape = app.input["shape"]
inputs = [gr.Textbox(lines=4, label="The input, as a JSON list of numbers, shaped " + " x ".join(str(d) for d in shape))]
examples = None


def predict(raw):
    try:
        return read_answer(model.predict({"tensor": json.loads(raw), "shape": shape}))
    except Exception as error:
        raise gr.Error(str(error))


def build():
    if report["failures"] or model is None:
        with gr.Blocks(title=app.title) as broken:
            gr.Markdown("## " + app.title + "\n\nThis app's model does not give the answers DLWAY got for its test cases, so it is not offering predictions.")
            gr.Code(selftest.explain(report), label="Self-test")
        return broken
    single = gr.Interface(fn=predict, inputs=inputs, outputs=output_components(), title=app.title, description=about(), examples=examples, flagging_mode="never")
    return single


demo = build()

if __name__ == "__main__":
    demo.launch()
