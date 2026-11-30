# customer as a REST API

Made by DLWAY from a model trained in the browser. The model is an ONNX file and runs on ONNX Runtime: TensorFlow is not needed.

## What it takes and gives

- **Takes:** 5 values: age, income, member, plan, score
- **Gives:** prediction: one of stays, unsure, leaves

## Run it

Python 3.10 to 3.13. It was tested with Python 3.12 and ONNX Runtime 1.31.0, a small install.

```
pip install -r requirements.txt
uvicorn api:app --port 8000
```

Then open http://localhost:8000/docs for the interactive documentation.

## What is in this folder

- `dlway.json`: what the model takes and gives, with the hash of every file of the model.
- `model/model.onnx`: the model, as an ONNX file. `dlway_runtime.py` runs it on ONNX Runtime.
- `tests.json`: sample inputs with the answers DLWAY got for them.
- `app.json`: the page's words, controls and examples. Edit it to change the app.
- `dlway_runtime.py`, `dlway_app.py`, `selftest.py`: the runtime, what the apps share, and the self-test.
- `api.py`: the API. `POST /predict`, `POST /predict/batch`, `GET /signature`, `GET /healthz`.
- `Dockerfile`: `docker build -t model-api . && docker run -p 8000:8000 model-api`.
Set `DLWAY_API_KEY` to ask for an `X-API-Key` header on `/predict`. It is off when the variable is not set.
- `requirements.txt`: the libraries, at the versions this was tested with.

Check the model any time: `python selftest.py` runs the test cases and says whether this copy gives the answers DLWAY got.

## Put it online

**Any host that runs a container:** build the `Dockerfile`. **Hugging Face:** a Docker Space, with `sdk: docker` and `app_port: 8000` in the README's header.

Nothing is hosted by DLWAY: this folder is yours.
