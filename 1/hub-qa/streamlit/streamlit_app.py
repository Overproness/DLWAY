"""A Streamlit app for a Hugging Face model, made by DLWAY.

Run it:   pip install -r requirements.txt
          streamlit run streamlit_app.py
"""

import streamlit as st

import hub_model

st.set_page_config(page_title=hub_model.MODEL_ID, page_icon="🤗")
st.title(hub_model.MODEL_ID)
st.caption(hub_model.TASK.replace("-", " ").capitalize() + " · runs on this machine with transformers")

value = st.text_input("Question", help=hub_model.HINT or None)
context = st.text_area("Passage", value=hub_model.EXTRA["context"], height=200, help="The text the answer is to be found in.")
ready = bool(value.strip()) and bool(context.strip())

if st.button("Run", type="primary", disabled=not ready):
    try:
        with st.spinner("Running… the first time the model is downloaded."):
            result = hub_model.run(value, context=context)
    except Exception as error:
        st.error(str(error))
        st.stop()
    answer = hub_model.headline(result)
    if answer:
        st.markdown("### " + answer)
    st.json(result)
