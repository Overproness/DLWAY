# customer as a Streamlit app

Made by DLWAY from a model trained in the browser. The model runs on Keras, from the layers and weights TensorFlow.js saved.

## What it takes and gives

- **Takes:** 5 values: age, income, member, plan, score
- **Gives:** prediction: one of stays, unsure, leaves

## Run it

Python 3.10 to 3.13. It was tested with Python 3.12, TensorFlow 2.21.0 and tf-keras 2.21.0 (Keras 3 cannot read the layers TensorFlow.js writes, which is why the model runs on tf-keras). TensorFlow is a large install, a few hundred megabytes.

```
pip install -r requirements.txt
streamlit run streamlit_app.py
```

## What is in this folder

- `dlway.json`: what the model takes and gives, with the hash of every file of the model.
- `model/`: the model in TensorFlow.js's layers format. `dlway_runtime.py` rebuilds it on Keras and copies the weights in.
- `tests.json`: sample inputs with the answers DLWAY got for them.
- `app.json`: the page's words, controls and examples. Edit it to change the app.
- `dlway_runtime.py`, `dlway_app.py`, `selftest.py`: the runtime, what the apps share, and the self-test.
- `streamlit_app.py`: the app. It checks the model against `tests.json` when it starts and shows a failure in place of the form.
- `Dockerfile`: runs the app on port 7860, for a Docker host (Hugging Face Docker Spaces use that port).
- `requirements.txt`: the libraries, at the versions this was tested with.

Check the model any time: `python selftest.py` runs the test cases and says whether this copy gives the answers DLWAY got.

## Put it online

**Streamlit Community Cloud:** put this folder in a GitHub repository, then at https://share.streamlit.io choose *Create app*, pick the repository and set the main file to `streamlit_app.py`.
**Docker:** `docker build -t model-app . && docker run -p 7860:7860 model-app`.

Nothing is hosted by DLWAY: this folder is yours.
