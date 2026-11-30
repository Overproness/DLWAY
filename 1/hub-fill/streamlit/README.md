# hf-internal-testing/tiny-random-DistilBertForMaskedLM as a Streamlit app

Made by DLWAY. It runs the Hugging Face model `hf-internal-testing/tiny-random-DistilBertForMaskedLM` (fill-mask) on the machine that runs the app, with the transformers library. The model is downloaded from the Hub the first time it is used.

## Run it

```
pip install -r requirements.txt
streamlit run streamlit_app.py
```

Python 3.10 to 3.13. Tested with transformers 5.20.0 and PyTorch 2.14.1. PyTorch is a large install.

Put the model's mask word where a word is missing (for most models: [MASK] or <mask>).

Nothing is hosted by DLWAY: this folder is yours.
