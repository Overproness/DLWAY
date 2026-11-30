# hf-internal-testing/tiny-random-M2M100ForConditionalGeneration as a Streamlit app

Made by DLWAY. It runs the Hugging Face model `hf-internal-testing/tiny-random-M2M100ForConditionalGeneration` (translation) on the machine that runs the app, with the transformers library. The model is downloaded from the Hub the first time it is used.

## Run it

```
pip install -r requirements.txt
streamlit run streamlit_app.py
```

Python 3.10 to 3.13. Tested with transformers 4.57.6 and PyTorch 2.14.1. PyTorch is a large install.

This task is pinned to transformers 4.57.6, the last version that still has its pipeline (transformers 5 removed it).

Besides the text, it asks for from and to. They start as you set them in DLWAY, and are the keywords of `hub_model.run`.

Nothing is hosted by DLWAY: this folder is yours.
