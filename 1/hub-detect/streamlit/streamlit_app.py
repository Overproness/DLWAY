"""A Streamlit app for a Hugging Face model, made by DLWAY.

Run it:   pip install -r requirements.txt
          streamlit run streamlit_app.py
"""

import streamlit as st

import hub_model

st.set_page_config(page_title=hub_model.MODEL_ID, page_icon="🤗")
st.title(hub_model.MODEL_ID)
st.caption(hub_model.TASK.replace("-", " ").capitalize() + " · runs on this machine with transformers")

upload = st.file_uploader("Picture", type=["png", "jpg", "jpeg", "webp", "bmp", "gif"])
value = None
if upload is not None:
    from PIL import Image

    value = Image.open(upload).convert("RGB")
    st.image(value, width=240)
threshold = st.slider("Least sure to show", min_value=0.05, max_value=0.99, value=hub_model.EXTRA["threshold"], step=0.05)
ready = value is not None

if st.button("Run", type="primary", disabled=not ready):
    try:
        with st.spinner("Running… the first time the model is downloaded."):
            result = hub_model.run(value, threshold=threshold)
    except Exception as error:
        st.error(str(error))
        st.stop()
    answer = hub_model.headline(result)
    if answer:
        st.markdown("### " + answer)
    st.image(hub_model.annotate(value, result))
    st.json(result)
