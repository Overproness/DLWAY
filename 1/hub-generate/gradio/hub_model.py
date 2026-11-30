"""The model this app runs: a Hugging Face model, through transformers' pipeline. Made by DLWAY.

The model is downloaded from the Hugging Face Hub the first time it is used, and kept by the transformers library after that.
"""

from __future__ import annotations

MODEL_ID = "sshleifer/tiny-gpt2"
TASK = "text-generation"
INPUT = "text"  # the first input: text, image or audio
ANSWER = "text"  # how the answer is shown: classes, answer, boxes or text
OPTIONS = {"max_new_tokens": 8, "do_sample": False}  # keyword arguments for every call of the pipeline
HINT = ""
MODE = "complete"  # chat: the text is a message to a model that follows instructions; complete: the text is continued
SYSTEM = "You are a helpful assistant."
# What the task asks for besides the first input, with the values the apps start from.
EXTRA = {}

_pipeline = None


def load():
    """The pipeline, made once."""
    global _pipeline
    if _pipeline is None:
        from transformers import pipeline

        _pipeline = pipeline(TASK, model=MODEL_ID)
    return _pipeline


def json_safe(value):
    """The answer with numpy numbers made into plain ones, so that it can be shown and sent as JSON."""
    if isinstance(value, dict):
        return {key: json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [json_safe(item) for item in value]
    if hasattr(value, "item") and callable(value.item) and getattr(value, "ndim", 1) == 0:
        return value.item()
    if hasattr(value, "tolist"):
        return value.tolist()
    return value


def split_labels(text) -> list[str]:
    """The labels a person typed, separated by commas. At least two are needed to choose between."""
    labels = [label.strip() for label in str(text or "").split(",") if label.strip()]
    if len(labels) < 2:
        raise ValueError("Enter at least two labels, separated by commas.")
    return labels


def _call(pipe, value, extra):
    """Asks the pipeline, the way the task wants to be asked."""
    if MODE == "chat" and getattr(pipe.tokenizer, "chat_template", None):
        messages = ([{"role": "system", "content": SYSTEM}] if SYSTEM.strip() else []) + [{"role": "user", "content": value}]
        return pipe(messages, **OPTIONS)
    return pipe(value, **OPTIONS)


def run(value, **extra):
    """Runs the model on a text, a PIL picture or the path of an audio file, and returns what the pipeline answers.

    The other inputs the task takes (see EXTRA) are given by name: run(text, labels="good, bad").
    """
    return json_safe(_call(load(), value, extra))


def headline(result) -> str:
    """The answer in a few words, where the task has one: the top label, the text it wrote, the objects it found."""
    items = result if isinstance(result, list) else [result]
    if ANSWER == "boxes":
        found = [item for item in items if isinstance(item, dict) and "box" in item]
        if not found:
            return "Nothing found above the threshold."
        return f"{len(found)} found: " + ", ".join(f"{item['label']} ({item['score']:.0%})" for item in found)
    first = items[0] if items else None
    if isinstance(first, list) and first:
        first = first[0]
    if not isinstance(first, dict):
        return ""
    if "answer" in first:
        return f"{first['answer']} ({first['score']:.1%})" if "score" in first else str(first["answer"])
    for key in ("generated_text", "summary_text", "translation_text", "text"):
        if key in first:
            said = first[key]
            # A conversation comes back as the messages, the model's last.
            return str(said[-1]["content"]) if isinstance(said, list) and said and isinstance(said[-1], dict) else str(said)
    if "label" in first and "score" in first:
        return f"{first['label']} ({first['score']:.1%})"
    if "token_str" in first and "score" in first:
        return f"{first['token_str'].strip()} ({first['score']:.1%})"
    if "entity_group" in first:
        return ", ".join(f"{item['word']} ({item['entity_group']})" for item in items if isinstance(item, dict) and "word" in item)
    return ""


def annotate(image, result):
    """The picture with a box and a name round each object the model found."""
    from PIL import ImageDraw

    picture = image.copy()
    draw = ImageDraw.Draw(picture)
    for item in result or []:
        box = item["box"]
        draw.rectangle([box["xmin"], box["ymin"], box["xmax"], box["ymax"]], outline="red", width=3)
        draw.text((box["xmin"] + 4, box["ymin"] + 4), f"{item['label']} {item['score']:.0%}", fill="red")
    return picture
