# hf-internal-testing/tiny-random-VisionEncoderDecoderModel-vit-gpt2 as a Gradio app

Made by DLWAY. It runs the Hugging Face model `hf-internal-testing/tiny-random-VisionEncoderDecoderModel-vit-gpt2` (image-to-text) on the machine that runs the app, with the transformers library. The model is downloaded from the Hub the first time it is used.

## Run it

```
pip install -r requirements.txt
python app.py
```

Python 3.10 to 3.13. Tested with transformers 4.57.6 and PyTorch 2.14.1. PyTorch is a large install.

This task is pinned to transformers 4.57.6, the last version that still has its pipeline (transformers 5 removed it). For the same reason it uses Gradio 6.17.3, the newest that works with it.

Nothing is hosted by DLWAY: this folder is yours.
