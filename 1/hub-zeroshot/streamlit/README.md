# MoritzLaurer/xtremedistil-l6-h256-zeroshot-v1.1-all-33 as a Streamlit app

Made by DLWAY. It runs the Hugging Face model `MoritzLaurer/xtremedistil-l6-h256-zeroshot-v1.1-all-33` (zero-shot-classification) on the machine that runs the app, with the transformers library. The model is downloaded from the Hub the first time it is used.

## Run it

```
pip install -r requirements.txt
streamlit run streamlit_app.py
```

Python 3.10 to 3.13. Tested with transformers 5.20.0 and PyTorch 2.14.1. PyTorch is a large install.

Besides the text, it asks for labels and more than one label can be true. They start as you set them in DLWAY, and are the keywords of `hub_model.run`.

Nothing is hosted by DLWAY: this folder is yours.
