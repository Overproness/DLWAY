"""Runs one generated Python app and checks that it works and answers the way the model's own runtime does.

    python scripts/deploy-python-apps-check.py <folder of the app> <streamlit|gradio|api|notebook>

The folder is one of the Python targets scripts/deploy-python-smoke.mjs writes (via __tests__/deploy/pythonApps.test.ts). What is checked:

  streamlit  the app runs without an exception, shows the title and no error, the Run button gives the answer the model gives for the form's values,
             and an example fills the form
  gradio     the interface is built, launched and called through its own client, and its answer is the model's
  api        /healthz, /signature, /predict and /predict/batch answer, a wrong value is a 422 with the reason, an API key is asked for when
             DLWAY_API_KEY is set, and a model whose self-test fails is a 503 with the reason
  notebook   every cell runs in a fresh kernel, the model loads and the self-test passes

Exit status 0 when everything holds. It prints what it did, one line for each thing, so a failure says where.
"""

from __future__ import annotations

import importlib.util
import io
import json
import os
import socket
import sys
from pathlib import Path


def say(message: str) -> None:
    print("  " + message, flush=True)


def require(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def start(folder: Path):
    os.chdir(folder)
    sys.path.insert(0, str(folder))


def expected_answer(folder: Path, values):
    """What the model gives for these values, from the runtime in the folder."""
    import dlway_runtime as runtime

    model = runtime.load(str(folder))
    return model, model.predict(values)


def sample_value(field: dict):
    """A value a visitor might enter for a field that has no starting value."""
    kind = field.get("type")
    if kind == "category":
        return (field.get("options") or [""])[0]
    if kind == "boolean":
        return False
    if kind == "date":
        return "2021-03-05"
    if kind == "text":
        return "hello world"
    low, high = field.get("min"), field.get("max")
    return (low + high) / 2 if low is not None and high is not None else 0.5


def starting_input(app):
    """An input of the kind the app takes, and what to give a client for it."""
    kind = app.input["kind"]
    if kind == "tabular":
        # Where the form starts blank and a blank is not allowed, a visitor has to enter something.
        values = dict(app.start_values())
        for field in app.fields:
            if values.get(field["name"]) is None and field.get("required"):
                values[field["name"]] = sample_value(field)
        return values
    if kind == "text":
        example = next((e["text"] for e in app.examples if "text" in e), "great product would buy again")
        return example
    if kind == "image":
        return None
    return {"tensor": [0.1] * int(__import__("math").prod(app.input["shape"])), "shape": app.input["shape"]}


def png_bytes() -> bytes:
    from PIL import Image

    image = Image.new("RGB", (23, 17))
    for x in range(23):
        for y in range(17):
            image.putpixel((x, y), (x * 10 % 256, y * 14 % 256, (x * y) % 256))
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


# -- Streamlit -----------------------------------------------------------------


def check_streamlit(folder: Path) -> None:
    start(folder)
    from dlway_app import App
    from streamlit.testing.v1 import AppTest

    app = App.load()
    kind = app.input["kind"]
    at = AppTest.from_file(str(folder / "streamlit_app.py"), default_timeout=180).run()
    require(not at.exception, f"the app raised: {[e.value for e in at.exception]}")
    require(at.title and at.title[0].value == app.title, f"the title is {at.title[0].value if at.title else None!r}, not {app.title!r}")
    require(not at.error, f"the app shows an error: {[e.value for e in at.error]}")
    say(f"runs, titled {app.title!r}, no error ({kind} input)")

    run = next((b for b in at.button if b.label == app.strings["run"]), None)
    require(run is not None, "no Run button")

    if kind == "tabular":
        values = app.start_values()
        # The slider and the number box hold numbers; the select holds the option; the form is what the model is asked.
        for field in app.fields:
            if values.get(field["name"]) is None and field.get("required"):
                at.session_state["field-" + field["name"]] = sample_value(field)
        at = at.run()
        run = next(b for b in at.button if b.label == app.strings["run"])
        run.click()
        at = at.run()
        require(not at.exception, f"Run raised: {[e.value for e in at.exception]}")
        require(not at.error, f"Run shows an error: {[e.value for e in at.error]}")
        _, answered = expected_answer(folder, {k: at.session_state["field-" + k] for k in values})
        shown = [app.shown(r, i) for i, r in enumerate(answered.values())]
        labels = [s.get("label") or s.get("text") for s in shown]
        headings = [m.value for m in at.markdown if m.value.startswith("### ")]
        require(all(("### " + str(label)) in headings for label in labels), f"the answer {labels} is not among the headings {headings}")
        say(f"Run gives the model's answer: {labels}")
        examples = [b for b in at.button if b.key and b.key.startswith("example-")]
        if app.examples and app.block_shown("examples"):
            require(len(examples) == min(len(app.examples), len(examples)) and examples, "the examples are not offered as buttons")
            examples[0].click()
            at = at.run()
            first = app.examples[0]["values"]
            name, value = next(iter(first.items()))
            got = at.session_state["field-" + name]
            require(got == value or float(got) == float(value), f"the example did not fill {name}: {got!r} is not {value!r}")
            say(f"the example {app.examples[0]['label']!r} fills the form")
    elif kind == "text":
        at.text_area[0].set_value(starting_input(app))
        run = next(b for b in at.button if b.label == app.strings["run"])
        run.click()
        at = at.run()
        require(not at.exception and not at.error, f"the text answer raised or showed an error: {[e.value for e in at.error]}")
        require(any(m.value.startswith("### ") for m in at.markdown), "no answer shown for a text")
        say("a text gets an answer")
    elif kind == "image":
        run.click()
        at = at.run()
        require(not at.exception, "Run with no picture raised")
        require(any(app.strings["choosePicture"] in e.value for e in at.error), f"Run with no picture should ask for one, shows: {[e.value for e in at.error]}")
        say("with no picture, it asks for one")
    else:
        at.text_area[0].set_value(json.dumps([0.1] * int(__import__("math").prod(app.input["shape"]))))
        run = next(b for b in at.button if b.label == app.strings["run"])
        run.click()
        at = at.run()
        require(not at.exception and not at.error, f"the tensor answer raised or showed an error: {[e.value for e in at.error]}")
        say("a tensor gets an answer")

    # A wrong value is said in words, not shown as a crash.
    if kind == "tabular" and app.fields:
        first = app.fields[0]
        key = "field-" + first["name"]
        if app.control(first) in ("number",):
            at.session_state[key] = None
            at = at.run()
            run = next(b for b in at.button if b.label == app.strings["run"])
            run.click()
            at = at.run()
            if first.get("default") is None and first.get("required"):
                require(any("Enter a value" in e.value for e in at.error), "a blank field with no starting value should be named")
                say("a blank field is named, not read as 0")
            elif first.get("default") is None:
                require(not at.exception, "a blank field the preparation fills should not raise")
                say("a blank field the preparation fills is left to it")


# -- Gradio --------------------------------------------------------------------


def check_gradio(folder: Path) -> None:
    start(folder)
    from dlway_app import App

    app = App.load()
    kind = app.input["kind"]
    spec = importlib.util.spec_from_file_location("generated_gradio_app", folder / "app.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    require(not module.report["failures"], "the self-test failed")
    demo = module.demo
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    demo.launch(prevent_thread_lock=True, server_name="127.0.0.1", server_port=port, quiet=True)
    try:
        from gradio_client import Client, handle_file

        client = Client(f"http://127.0.0.1:{port}", verbose=False)
        if kind == "tabular":
            given = starting_input(app)
            args = [given[f["name"]] for f in app.fields]
        elif kind == "text":
            args = [starting_input(app)]
        elif kind == "image":
            path = folder / "probe.png"
            path.write_bytes(png_bytes())
            args = [handle_file(str(path))]
        else:
            args = [json.dumps([0.1] * int(__import__("math").prod(app.input["shape"])))]
        result = client.predict(*args, api_name="/predict")
        require(result is not None, "no answer from /predict")
        say(f"answers through its own client: {str(result)[:90]}")
        if kind == "tabular":
            values = {f["name"]: args[i] for i, f in enumerate(app.fields)}
            _, answered = expected_answer(folder, values)
            first = next(iter(answered.values()))
            shown = app.shown(first, 0)
            got = result[0] if isinstance(result, (tuple, list)) else result
            label = got.get("label") if isinstance(got, dict) else None
            if shown["kind"] == "classes":
                require(label == shown["label"], f"the interface says {label!r}, the model says {shown['label']!r}")
                say(f"the interface's answer {label!r} is the model's")
            if app.block_shown("batch"):
                info = client.view_api(return_format="dict")
                names = list(info["named_endpoints"])
                require(any("score" in n for n in names), f"no CSV scoring endpoint among {names}")
                say("a CSV can be scored: " + ", ".join(names))
    finally:
        demo.close()


# -- The API -------------------------------------------------------------------


def check_api(folder: Path) -> None:
    start(folder)
    from dlway_app import App

    app = App.load()
    kind = app.input["kind"]
    spec = importlib.util.spec_from_file_location("generated_api", folder / "api.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules["generated_api"] = module
    spec.loader.exec_module(module)
    from fastapi.testclient import TestClient

    client = TestClient(module.app)
    health = client.get("/healthz")
    require(health.status_code == 200 and health.json()["status"] == "ok", f"/healthz is {health.status_code} {health.text}")
    say(f"/healthz: {health.json()}")
    signature = client.get("/signature").json()
    require(signature["input"]["kind"] == kind, "/signature does not say what the model takes")
    require(client.get("/openapi.json").status_code == 200, "no OpenAPI document")

    if kind == "image":
        response = client.post("/predict", files={"file": ("probe.png", png_bytes(), "image/png")})
        require(response.status_code == 200, f"/predict with a picture is {response.status_code} {response.text}")
        say(f"/predict takes an upload: {list(response.json()['outputs'])}")
        bad = client.post("/predict", files={"file": ("probe.txt", b"not a picture", "text/plain")})
        require(bad.status_code == 422 and bad.json()["detail"], f"a file that is not a picture should be 422 with the reason, got {bad.status_code}")
        say("a file that is not a picture: 422 with the reason")
    else:
        if kind == "tabular":
            body = {}
            for field in app.fields:
                if field.get("default") is None and field.get("required"):
                    body[field["name"]] = sample_value(field)
        elif kind == "text":
            body = {"text": starting_input(app)}
        else:
            body = {"tensor": [0.1] * int(__import__("math").prod(app.input["shape"]))}
        response = client.post("/predict", json=body)
        require(response.status_code == 200, f"/predict is {response.status_code} {response.text}")
        outputs = response.json()["outputs"]
        require(outputs, "/predict gave no outputs")
        say(f"/predict: {[(k, v.get('label', v.get('value'))) for k, v in outputs.items()]}")
        if kind == "tabular":
            values = {f["name"]: body.get(f["name"], f.get("default")) for f in app.fields}
            _, answered = expected_answer(folder, values)
            for name, result in answered.items():
                got = outputs[name]
                if result["kind"] in ("classes", "binary"):
                    require(got["label"] == result["label"], f"/predict says {got['label']!r} for {name}, the model says {result['label']!r}")
                else:
                    require(abs(got["value"] - result["value"]) < 1e-6, f"/predict says {got['value']} for {name}, the model says {result['value']}")
            say("/predict gives the model's answer, output by output")
        batch = client.post("/predict/batch", json={"rows": [body, body]})
        require(batch.status_code == 200 and len(batch.json()["results"]) == 2, f"/predict/batch is {batch.status_code} {batch.text}")
        say("/predict/batch answers each row")
        if kind == "tabular" and app.fields:
            wrong = dict(body)
            wrong[app.fields[0]["name"]] = "not a number"
            invalid = client.post("/predict", json=wrong)
            require(invalid.status_code == 422, f"a value that is not a number should be 422, got {invalid.status_code}")
            say("a value that is not a number: 422")

    # An API key, when one is set.
    os.environ["DLWAY_API_KEY"] = "secret"
    try:
        if kind == "image":
            call = lambda headers: client.post("/predict", files={"file": ("p.png", png_bytes(), "image/png")}, headers=headers)  # noqa: E731
        else:
            payload = body
            call = lambda headers: client.post("/predict", json=payload, headers=headers)  # noqa: E731
        require(call({}).status_code == 401, "with DLWAY_API_KEY set, a request with no key should be 401")
        require(call({"X-API-Key": "wrong"}).status_code == 401, "a wrong key should be 401")
        require(call({"X-API-Key": "secret"}).status_code == 200, "the right key should be answered")
        say("DLWAY_API_KEY is asked for when set")
    finally:
        os.environ.pop("DLWAY_API_KEY", None)

    # A model that fails its self-test does not answer.
    module.broken = True
    module.report = {"total": 3, "passed": 2, "skipped": False, "failures": [{"label": "the starting values", "worstDifference": 0.5}]}
    response = client.get("/healthz")
    require(response.status_code == 503, "/healthz should be 503 when the self-test fails")
    refused = client.post("/predict", **({"files": {"file": ("p.png", png_bytes(), "image/png")}} if kind == "image" else {"json": body}))
    require(refused.status_code == 503 and "the starting values" in refused.json()["detail"], f"/predict should be 503 with the reason, got {refused.status_code} {refused.text}")
    say("a failing self-test: /healthz and /predict are 503 with the reason")


# -- The notebook --------------------------------------------------------------


def check_notebook(folder: Path) -> None:
    start(folder)
    import nbformat
    from nbclient import NotebookClient

    notebook = nbformat.read(str(folder / "model.ipynb"), as_version=4)
    nbformat.validate(notebook)
    say(f"a valid notebook of {len(notebook.cells)} cells")
    client = NotebookClient(notebook, timeout=600, kernel_name="python3", resources={"metadata": {"path": str(folder)}})
    client.execute()
    printed = "\n".join(
        "".join(output.get("text", "")) for cell in notebook.cells if cell.cell_type == "code" for output in cell.get("outputs", []) if output.get("output_type") == "stream"
    )
    require("loaded." in printed, f"the notebook did not say the model loaded. It printed: {printed[:300]}")
    require("test cases give the answers DLWAY got" in printed, f"the self-test did not pass in the notebook. It printed: {printed[:400]}")
    errors = [o for cell in notebook.cells if cell.cell_type == "code" for o in cell.get("outputs", []) if o.get("output_type") == "error"]
    require(not errors, f"a cell raised: {errors}")
    say("every cell ran, the model loaded, the self-test passed")


# -- A Hugging Face model as an app -------------------------------------------


def hub_input(folder: Path):
    """What to ask the model: the first input, by the kind hub_model.py says it takes, and the other inputs the task has (hub_model.EXTRA, filled in where the task needs something)."""
    import hub_model

    extra = dict(hub_model.EXTRA)
    if hub_model.INPUT == "text":
        value = "This is a small test of the model."
        if hub_model.TASK == "question-answering":
            value = "Where do the Smiths live?"
            extra["context"] = "The Smiths live in a small house in Leeds, near the river."
        elif hub_model.TASK == "fill-mask":
            value = f"The capital of France is {hub_model.load().tokenizer.mask_token}."
        elif hub_model.TASK == "zero-shot-classification":
            value = "The team scored twice in the last ten minutes of the match."
        return value, extra
    if hub_model.INPUT == "image":
        from PIL import Image

        return Image.open(io.BytesIO(png_bytes())).convert("RGB"), extra
    raise AssertionError("audio is not run here: it needs ffmpeg")


def form_values(extra: dict) -> dict:
    """The extra inputs as a form posts them."""
    return {key: str(value) for key, value in extra.items()}


def check_headline_and_boxes(result) -> None:
    """The answer reads as words, and a detector's boxes make a picture."""
    import hub_model

    words = hub_model.headline(result)
    require(isinstance(words, str), "headline did not return text")
    if hub_model.ANSWER == "boxes":
        require(words, "a detector's headline says something, even when it found nothing")
    if hub_model.ANSWER in ("classes", "answer"):
        require(words, f"a {hub_model.ANSWER} answer has a headline, got {result!r}")
    say(f"headline: {words[:70]}")


def check_hub(folder: Path, target: str) -> None:
    start(folder)
    import hub_model

    value, extra = hub_input(folder)
    direct = hub_model.run(value, **extra)
    # A detector may find nothing above its threshold, and says so; the other tasks always answer.
    require(direct or (hub_model.ANSWER == "boxes" and direct == []), "the pipeline answered nothing")
    say(f"{hub_model.MODEL_ID} ({hub_model.TASK}) answers: {str(direct)[:80]}")
    check_headline_and_boxes(direct)
    if hub_model.ANSWER == "boxes":
        from PIL import Image

        require(isinstance(hub_model.annotate(value, direct), Image.Image), "annotate did not give back a picture")
        # Asked to show whatever it finds, however unsure, the detector has boxes to draw.
        loud = hub_model.run(value, **{**extra, "threshold": 0.0001})
        require(loud and all("box" in item for item in loud), f"nothing to draw even at the lowest threshold: {loud!r}"[:200])
        drawn = hub_model.annotate(value, loud)
        require(drawn.tobytes() != value.tobytes(), "annotate drew nothing on the picture")
        require(hub_model.headline(loud).startswith(f"{len(loud)} found"), f"the headline does not count the objects: {hub_model.headline(loud)}")
        say(f"annotate draws {len(loud)} boxes on a copy of the picture")
    # The task refuses what it cannot answer, in words.
    if hub_model.TASK in ("zero-shot-classification", "zero-shot-image-classification"):
        try:
            hub_model.run(value, **{**extra, "labels": "only one"})
            raise AssertionError("one label was accepted")
        except ValueError as error:
            require("at least two labels" in str(error), f"the refusal does not say why: {error}")
        say("fewer than two labels is refused with the reason")
    if hub_model.TASK == "text-generation":
        # A conversation is sent as messages to a model that has a chat template (a real chat model is too large for a test), read back from the model's last message, and a model without
        # a template is simply continued. Stand-ins for the pipeline, put where the app keeps it.
        sent = []

        class Tokenizer:
            def __init__(self, template):
                self.chat_template = template

        class Stand:
            def __init__(self, template):
                self.tokenizer = Tokenizer(template)

            def __call__(self, given, **kwargs):
                sent.append(given)
                return [{"generated_text": given + [{"role": "assistant", "content": "hi there"}] if isinstance(given, list) else given + " ..."}]

        real = (hub_model._pipeline, hub_model.MODE, hub_model.SYSTEM)
        try:
            hub_model.MODE, hub_model.SYSTEM = "chat", "Be brief."
            hub_model._pipeline = Stand("template")
            answer = hub_model.run("Hello")
            require(sent[-1] == [{"role": "system", "content": "Be brief."}, {"role": "user", "content": "Hello"}], f"the conversation was not sent as messages: {sent[-1]!r}")
            require(hub_model.headline(answer) == "hi there", f"the model's last message is not the headline: {hub_model.headline(answer)!r}")
            hub_model._pipeline = Stand(None)
            hub_model.run("Hello")
            require(sent[-1] == "Hello", "a model with no chat template should be continued, not sent messages")
        finally:
            hub_model._pipeline, hub_model.MODE, hub_model.SYSTEM = real
        say("a conversation goes as messages, its last message is the headline, and a model with no template is continued")
    if hub_model.TASK == "question-answering":
        try:
            hub_model.run(value, context="  ")
            raise AssertionError("a missing passage was accepted")
        except ValueError as error:
            require("passage" in str(error), f"the refusal does not say why: {error}")
        say("a missing passage is refused with the reason")
    if target == "streamlit":
        from streamlit.testing.v1 import AppTest

        at = AppTest.from_file(str(folder / "streamlit_app.py"), default_timeout=600).run()
        require(not at.exception, f"the app raised: {[e.value for e in at.exception]}")
        if hub_model.INPUT == "text":
            # The first input is the one titled for the task; the other inputs start from EXTRA, so one the visitor must fill is given a value here.
            first = at.text_area[0] if len(at.text_area) > 0 and hub_model.TASK != "question-answering" else at.text_input[0]
            first.set_value(value)
            if hub_model.TASK == "question-answering":
                at.text_area[0].set_value(extra["context"])
            for widget in at.text_input:
                if widget.label == "Labels":
                    require(widget.value == hub_model.EXTRA["labels"], "the labels do not start as the deployment set them")
            at = at.run()
            run = next(b for b in at.button if b.label == "Run")
            require(not run.disabled, "Run should be ready once the inputs are filled")
            run.click()
            at = at.run()
            require(not at.exception and not at.error, f"Run raised or showed an error: {[e.value for e in at.error]}")
            require(len(at.json) == 1, "the details were not shown")
            say("Run shows the model's answer")
        else:
            run = next(b for b in at.button if b.label == "Run")
            require(run.disabled, "Run should wait for a picture")
            say("Run waits for a picture")
            for key in extra:
                require(any(getattr(widget, "value", None) is not None for group in (at.text_input, at.slider, at.checkbox, at.text_area) for widget in group), f"the app does not ask for {key}")
            if extra:
                say("and asks for " + ", ".join(extra))
    elif target == "gradio":
        spec = importlib.util.spec_from_file_location("hub_gradio_app", folder / "app.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        sock = socket.socket()
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        sock.close()
        module.demo.launch(prevent_thread_lock=True, server_name="127.0.0.1", server_port=port, quiet=True)
        try:
            from gradio_client import Client, handle_file

            client = Client(f"http://127.0.0.1:{port}", verbose=False)
            if hub_model.INPUT == "text":
                first = value
            else:
                path = folder / "probe.png"
                path.write_bytes(png_bytes())
                first = handle_file(str(path))
            answered = client.predict(first, *extra.values(), api_name="/predict")
            require(answered is not None, "no answer through the client")
            expected = 3 if hub_model.ANSWER == "boxes" else 2
            require(isinstance(answered, (tuple, list)) and len(answered) == expected, f"expected {expected} outputs through the client, got {answered!r}"[:200])
            say(f"answers through its own client: {str(answered)[:80]}")
        finally:
            module.demo.close()
    else:
        spec = importlib.util.spec_from_file_location("hub_api", folder / "api.py")
        module = importlib.util.module_from_spec(spec)
        sys.modules["hub_api"] = module
        spec.loader.exec_module(module)
        from fastapi.testclient import TestClient

        client = TestClient(module.app)
        require(client.get("/healthz").json()["status"] == "ok", "/healthz is not ok")
        require(client.get("/signature").json()["extra"] == json.loads(json.dumps(hub_model.EXTRA)), "/signature does not list the other inputs")

        def post(headers=None, **overrides):
            body = {**extra, **overrides}
            if hub_model.INPUT == "text":
                first = "question" if hub_model.TASK == "question-answering" else "text"
                return client.post("/predict", json={first: value, **body}, headers=headers)
            return client.post("/predict", files={"file": ("probe.png", png_bytes(), "image/png")}, data=form_values(body), headers=headers)

        response = post()
        require(response.status_code == 200, f"/predict is {response.status_code} {response.text}")
        require(response.json()["result"] == direct, "/predict gives a different answer from the pipeline")
        say("/predict gives the pipeline's answer")
        if "labels" in extra:
            refused = post(labels="one")
            require(refused.status_code == 422 and "at least two labels" in refused.text, f"one label should be a 422 with the reason, got {refused.status_code} {refused.text}")
            say("one label is a 422 with the reason")
        os.environ["DLWAY_API_KEY"] = "secret"
        try:
            refused = post()
            require(refused.status_code == 401, f"with DLWAY_API_KEY set, a request with no key should be 401, got {refused.status_code}")
            require(post(headers={"X-API-Key": "secret"}).status_code == 200, "the right key should be accepted")
        finally:
            os.environ.pop("DLWAY_API_KEY", None)
        say("DLWAY_API_KEY is asked for when set")


CHECKS = {"streamlit": check_streamlit, "gradio": check_gradio, "api": check_api, "notebook": check_notebook}


def main() -> int:
    if len(sys.argv) != 3 or sys.argv[2] not in CHECKS:
        print(__doc__)
        return 2
    folder = Path(sys.argv[1]).resolve()
    print(f"{folder.parent.name} / {folder.name}", flush=True)
    try:
        # A folder with hub_model.py is a Hugging Face model's app, not a trained model's.
        if (folder / "hub_model.py").exists():
            check_hub(folder, sys.argv[2])
        else:
            CHECKS[sys.argv[2]](folder)
    except Exception as error:  # noqa: BLE001 - say what failed, with where
        import traceback

        traceback.print_exc()
        print(f"FAIL {folder.parent.name}/{folder.name}: {type(error).__name__}: {error}", flush=True)
        return 1
    print("ok", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
