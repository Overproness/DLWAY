"""A Gradio app for a Hugging Face model, made by DLWAY.

Run it:   pip install -r requirements.txt
          python app.py
"""

import gradio as gr

import hub_model


def predict(value):
    if value is None or (isinstance(value, str) and not value.strip()):
        raise gr.Error("Give the model something to read.")
    try:
        result = hub_model.run(value)
    except Exception as error:
        raise gr.Error(str(error))
    return hub_model.headline(result), result


demo = gr.Interface(
    fn=predict,
    inputs=[gr.Textbox(lines=6, label="Text to continue", info=hub_model.HINT or None)],
    outputs=[gr.Textbox(label="Answer"), gr.JSON(label="Details")],
    title=hub_model.MODEL_ID,
    description=hub_model.TASK.replace("-", " ").capitalize() + ", running on this machine with transformers.",
    flagging_mode="never",
)

if __name__ == "__main__":
    demo.launch()
