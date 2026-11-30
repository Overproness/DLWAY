"""A Streamlit app for a Hugging Face model, made by DLWAY.

Run it:   pip install -r requirements.txt
          streamlit run streamlit_app.py
"""

import streamlit as st

import hub_model

st.set_page_config(page_title=hub_model.MODEL_ID, page_icon="🤗")
st.title(hub_model.MODEL_ID)
st.caption(hub_model.TASK.replace("-", " ").capitalize() + " · runs on this machine with transformers")

value = st.text_area("Text", height=140, help=hub_model.HINT or None)
src_lang = st.text_input("From", value=hub_model.EXTRA["src_lang"], help="Language codes of this family look like en, fr, de.")
tgt_lang = st.text_input("To", value=hub_model.EXTRA["tgt_lang"], help="The language to translate into.")
ready = bool(value.strip()) and bool(tgt_lang.strip())

if st.button("Run", type="primary", disabled=not ready):
    try:
        with st.spinner("Running… the first time the model is downloaded."):
            result = hub_model.run(value, src_lang=src_lang, tgt_lang=tgt_lang)
    except Exception as error:
        st.error(str(error))
        st.stop()
    answer = hub_model.headline(result)
    if answer:
        st.markdown("### " + answer)
    st.json(result)
