"""A REST API for a Hugging Face model, made by DLWAY.

Run it:   pip install -r requirements.txt
          uvicorn api:app --port 8000
Then open http://localhost:8000/docs.

Set DLWAY_API_KEY to ask for an X-API-Key header on /predict.
"""

import os
from typing import Optional

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import RedirectResponse

import hub_model

app = FastAPI(title=hub_model.MODEL_ID, description=hub_model.TASK + " with transformers.", version="1")


def require_key(x_api_key: Optional[str] = Header(default=None)) -> None:
    expected = os.environ.get("DLWAY_API_KEY")
    if expected and x_api_key != expected:
        raise HTTPException(status_code=401, detail="Missing or wrong X-API-Key.")


@app.get("/", include_in_schema=False)
def home():
    return RedirectResponse("/docs")


@app.get("/healthz")
def healthz():
    return {"status": "ok", "model": hub_model.MODEL_ID, "task": hub_model.TASK}


@app.get("/signature")
def signature():
    return {"model": hub_model.MODEL_ID, "task": hub_model.TASK, "input": hub_model.INPUT, "extra": hub_model.EXTRA}


import tempfile
from pathlib import Path

from fastapi import File, Form, UploadFile


@app.post("/predict", dependencies=[Depends(require_key)])
async def predict(file: UploadFile = File(..., description="A picture."), threshold: float = Form(default=hub_model.EXTRA["threshold"])):
    try:
        import io
        from PIL import Image

        result = hub_model.run(Image.open(io.BytesIO(await file.read())).convert("RGB"), threshold=threshold)
    except Exception as error:
        raise HTTPException(status_code=422, detail=str(error))
    return {"answer": hub_model.headline(result), "result": result}
