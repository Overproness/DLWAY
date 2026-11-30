"""A REST API for the model in this folder, made by DLWAY.

Run it:   pip install -r requirements.txt
          uvicorn api:app --port 8000
Then open http://localhost:8000/docs for the interactive documentation.

POST /predict         one input, answered with the model's outputs
POST /predict/batch   several inputs at once
GET  /signature       what the model takes and gives
GET  /healthz         whether the model loaded and answers the way DLWAY did

Set DLWAY_API_KEY to ask for an X-API-Key header on /predict. It is off when the variable is not set.
The model runs on ONNX Runtime or on Keras, whichever the bundle holds. When the API starts it runs the bundle's test cases; if they fail, /predict answers 503 and says why.
"""

import os
from typing import Any, List, Optional

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import BaseModel, ConfigDict, Field

import selftest
from dlway_app import App

page = App.load()
model, report = selftest.ready()
broken = model is None or bool(report["failures"])

app = FastAPI(title=page.title, description=page.tagline or "A model made with DLWAY.", version="1")


def require_key(x_api_key: Optional[str] = Header(default=None)) -> None:
    expected = os.environ.get("DLWAY_API_KEY")
    if expected and x_api_key != expected:
        raise HTTPException(status_code=401, detail="Missing or wrong X-API-Key.")


def require_model() -> None:
    if broken:
        raise HTTPException(status_code=503, detail=selftest.explain(report))


@app.get("/", include_in_schema=False)
def home():
    return RedirectResponse("/docs")


@app.get("/healthz")
def healthz():
    body = {"status": "failing" if broken else "ok", "selftest": {"total": report["total"], "passed": report["passed"]}}
    return JSONResponse(body, status_code=503 if broken else 200)


@app.get("/signature")
def signature():
    return page.signature


class Row(BaseModel):
    """One input: a value for each field, by the column name the model was trained on."""

    model_config = ConfigDict(populate_by_name=True)

    age: Optional[int] = Field(40, description="in years; seen in training: 18 to 90")
    income: Optional[float] = Field(52000, description="Before tax; seen in training: 0 to 200000")
    member: Optional[bool] = Field(False)
    plan: Optional[str] = Field("2")
    score: Optional[float] = Field(5, description="seen in training: 0 to 10")


class Batch(BaseModel):
    rows: List[Row]


@app.post("/predict", dependencies=[Depends(require_key), Depends(require_model)])
def predict(row: Row):
    try:
        return {"outputs": model.predict(row.model_dump(by_alias=True))}
    except Exception as error:
        raise HTTPException(status_code=422, detail=str(error))


@app.post("/predict/batch", dependencies=[Depends(require_key), Depends(require_model)])
def predict_batch(batch: Batch):
    answered = model.predict_many([row.model_dump(by_alias=True) for row in batch.rows])
    return {"results": [{"error": a["error"]} if "error" in a else {"outputs": a} for a in answered]}
