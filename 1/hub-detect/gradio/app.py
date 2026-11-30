"""A Gradio app for a Hugging Face model, made by DLWAY.

Run it:   pip install -r requirements.txt
          python app.py
"""

import gradio as gr

import hub_model


def predict(value, threshold):
    if value is None or (isinstance(value, str) and not value.strip()):
        raise gr.Error("Give the model something to read.")
    try:
        result = hub_model.run(value, threshold=threshold)
    except Exception as error:
        raise gr.Error(str(error))
    return hub_model.headline(result), result, hub_model.annotate(value, result)


demo = gr.Interface(
    fn=predict,
    inputs=[gr.Image(type="pil", label="Picture"), gr.Slider(minimum=0.05, maximum=0.99, step=0.05, value=hub_model.EXTRA["threshold"], label="Least sure to show")],
    outputs=[gr.Textbox(label="Answer"), gr.JSON(label="Details"), gr.Image(label="Objects found")],
    title=hub_model.MODEL_ID,
    description=hub_model.TASK.replace("-", " ").capitalize() + ", running on this machine with transformers.",
    flagging_mode="never",
)

if __name__ == "__main__":
    demo.launch()
