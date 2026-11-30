"""A Gradio app for a Hugging Face model, made by DLWAY.

Run it:   pip install -r requirements.txt
          python app.py
"""

import gradio as gr

import hub_model


def predict(value, src_lang, tgt_lang):
    if value is None or (isinstance(value, str) and not value.strip()):
        raise gr.Error("Give the model something to read.")
    try:
        result = hub_model.run(value, src_lang=src_lang, tgt_lang=tgt_lang)
    except Exception as error:
        raise gr.Error(str(error))
    return hub_model.headline(result), result


demo = gr.Interface(
    fn=predict,
    inputs=[gr.Textbox(lines=5, label="Text", info=hub_model.HINT or None), gr.Textbox(label="From", value=hub_model.EXTRA["src_lang"], info="Language codes of this family look like en, fr, de."), gr.Textbox(label="To", value=hub_model.EXTRA["tgt_lang"], info="The language to translate into.")],
    outputs=[gr.Textbox(label="Answer"), gr.JSON(label="Details")],
    title=hub_model.MODEL_ID,
    description=hub_model.TASK.replace("-", " ").capitalize() + ", running on this machine with transformers.",
    flagging_mode="never",
)

if __name__ == "__main__":
    demo.launch()
