# customer as a notebook

Made by DLWAY from a model trained in the browser. The model is an ONNX file and runs on ONNX Runtime: TensorFlow is not needed.

## What it takes and gives

- **Takes:** 5 values: age, income, member, plan, score
- **Gives:** prediction: one of stays, unsure, leaves

## Run it

Python 3.10 to 3.13. It was tested with Python 3.12 and ONNX Runtime 1.31.0, a small install.

Open `model.ipynb` in Jupyter, or upload this folder to Colab or Kaggle and open it there. The first cell installs what it needs.

## What is in this folder

- `dlway.json`: what the model takes and gives, with the hash of every file of the model.
- `model/model.onnx`: the model, as an ONNX file. `dlway_runtime.py` runs it on ONNX Runtime.
- `tests.json`: sample inputs with the answers DLWAY got for them.
- `app.json`: the page's words, controls and examples. Edit it to change the app.
- `dlway_runtime.py`, `dlway_app.py`, `selftest.py`: the runtime, what the apps share, and the self-test.
- `model.ipynb`: loads the model, predicts, and runs the self-test.
- `requirements.txt`: the libraries, at the versions this was tested with.

Check the model any time: `python selftest.py` runs the test cases and says whether this copy gives the answers DLWAY got.

Nothing is hosted by DLWAY: this folder is yours.
