# customer as a Gradio app

Made by DLWAY from a model trained in the browser. The model is an ONNX file and runs on ONNX Runtime: TensorFlow is not needed.

## What it takes and gives

- **Takes:** 5 values: age, income, member, plan, score
- **Gives:** prediction: one of stays, unsure, leaves

## Run it

Python 3.10 to 3.13. It was tested with Python 3.12 and ONNX Runtime 1.31.0, a small install.

```
pip install -r requirements.txt
python app.py
```

## What is in this folder

- `dlway.json`: what the model takes and gives, with the hash of every file of the model.
- `model/model.onnx`: the model, as an ONNX file. `dlway_runtime.py` runs it on ONNX Runtime.
- `tests.json`: sample inputs with the answers DLWAY got for them.
- `app.json`: the page's words, controls and examples. Edit it to change the app.
- `dlway_runtime.py`, `dlway_app.py`, `selftest.py`: the runtime, what the apps share, and the self-test.
- `app.py`: the app. It checks the model against `tests.json` when it starts and shows a failure in place of the interface.
- `requirements.txt`: the libraries, at the versions this was tested with.

Check the model any time: `python selftest.py` runs the test cases and says whether this copy gives the answers DLWAY got.

## Put it online

**Hugging Face Space:** make a Space with the Gradio SDK, and upload this folder with `app.py` as the app file. Add `sdk: gradio` and `app_file: app.py` to the README's header.
**For a few hours, from a notebook:** `demo.launch(share=True)` gives a temporary public link that lasts 72 hours.

Nothing is hosted by DLWAY: this folder is yours.
