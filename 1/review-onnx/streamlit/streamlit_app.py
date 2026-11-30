"""A Streamlit app for the model in this folder, made by DLWAY.

Run it:   pip install -r requirements.txt
          streamlit run streamlit_app.py

What the model takes and gives is read from dlway.json, and the page's words, controls and examples from app.json, so editing app.json changes the app.
The model runs on ONNX Runtime or on Keras, whichever the bundle holds. When the app starts it runs selftest.py, which checks the model against the answers DLWAY got for its test cases.
"""

import streamlit as st

import selftest
from dlway_app import App, fill, percent

app = App.load()
st.set_page_config(page_title=app.title, page_icon="🧠")


@st.cache_resource(show_spinner="Loading the model…")
def load_all():
    return selftest.ready()


st.title(app.title)
if app.tagline:
    st.caption(app.tagline)
if app.description and app.block_shown("description"):
    st.markdown(app.description)

model, report = load_all()
if report["failures"]:
    st.error("This app's model does not give the answers DLWAY got for its test cases, so it is not offering predictions.")
    st.code(selftest.explain(report))
    st.stop()


# -- The input: a text --
st.session_state.setdefault("text", "")


def use_example(example):
    st.session_state["text"] = example.get("text", "")


if app.examples and app.block_shown("examples"):
    st.caption(app.strings["examples"])
    columns = st.columns(min(len(app.examples), 4))
    for index, example in enumerate(app.examples):
        columns[index % len(columns)].button(example["label"], key=f"example-{index}", on_click=use_example, args=(example,))

text = st.text_area(app.strings["enterText"], key="text", height=140)


def given():
    return text


# -- The answer --
def show(result, index):
    shown = app.shown(result, index)
    if len(app.signature["outputs"]) > 1:
        st.subheader(shown["name"])
    if shown["kind"] == "classes":
        st.markdown("### " + shown["label"])
        st.caption(app.sure_text(shown["confidence"]))
        for item in shown["top"]:
            st.progress(max(0.0, min(1.0, item["score"])), text=item["label"] + " · " + percent(item["score"]))
        note = app.unsure(shown["confidence"])
        if note:
            st.warning(note)
    elif shown["kind"] == "number":
        st.markdown("### " + shown["text"])
    else:
        st.json(shown["values"])


if st.button(app.strings["run"], type="primary"):
    try:
        values = given()
        outside = app.out_of_range(values) if isinstance(values, dict) else []
        st.session_state["answer"] = {"results": list(model.predict(values).values()), "outside": outside}
    except Exception as error:
        st.session_state["answer"] = {"error": str(error)}

answer = st.session_state.get("answer")
if answer is None:
    st.info(app.strings["noAnswer"])
elif "error" in answer:
    st.error(answer["error"])
else:
    for position, result in enumerate(answer["results"]):
        show(result, position)
    if answer["outside"]:
        st.warning(fill(app.strings["outsideRange"], {"fields": ", ".join(answer["outside"])}))


# -- About --
if app.block_shown("details") and any(app.card.get(k) for k in ("summary", "intendedUse", "limits", "license")):
    with st.expander(app.strings["details"]):
        for title, key in (("What it is", "summary"), ("What it is for", "intendedUse"), ("Where it falls short", "limits"), ("Licence", "license")):
            if app.card.get(key):
                st.markdown("**" + title + ".** " + app.card[key])
if app.disclaimer and app.block_shown("disclaimer"):
    st.caption(app.disclaimer)
if app.footer:
    st.caption(app.footer)
