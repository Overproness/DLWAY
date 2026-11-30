"""A Gradio app for a Hugging Face model, made by DLWAY.

Run it:   pip install -r requirements.txt
          python app.py
"""

import gradio as gr

import hub_model


def predict(value, context):
    if value is None or (isinstance(value, str) and not value.strip()):
        raise gr.Error("Give the model something to read.")
    try:
        result = hub_model.run(value, context=context)
    except Exception as error:
        raise gr.Error(str(error))
    return hub_model.headline(result), result


demo = gr.Interface(
    fn=predict,
    inputs=[gr.Textbox(lines=1, label="Question", info=hub_model.HINT or None), gr.Textbox(lines=8, label="Passage", value=hub_model.EXTRA["context"], info="The text the answer is to be found in.")],
    outputs=[gr.Textbox(label="Answer"), gr.JSON(label="Details")],
    title=hub_model.MODEL_ID,
    description=hub_model.TASK.replace("-", " ").capitalize() + ", running on this machine with transformers.",
    flagging_mode="never",
)

if __name__ == "__main__":
    demo.launch()
