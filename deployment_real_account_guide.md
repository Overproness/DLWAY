# Deployment: the real-account pass, step by step

Written 17 October 2026. This is the list of things the Deployment module was never run against, because they need a real Hugging Face account, a real GitHub account, a phone or a Docker daemon. Everything else in [deployment_module_plan.md](deployment_module_plan.md) was run for real on this machine (against stand-ins for Hugging Face and GitHub where an account was needed). Each part below says what to do, what you should see, what a failure looks like, and what to send back.

## Before you start

**You need**

- A Hugging Face account you do not mind making test Spaces in. Name everything `dlway-test-…` so it is easy to find and delete.
- A GitHub account, for parts 6 and 7.
- DLWAY running at an address the Hugging Face OAuth app lists as a redirect (`http://localhost:3000`, `http://127.0.0.1:3000` or `https://dlway.org`). The sign-in uses the client id in `.env.local`; restart `npm run dev` after any change there.
- A trained model to deploy. The quickest way: Data Hub → upload any small CSV with a label column → Model Builder → import a small graph, set the output's target column, train → on the "Kept model" strip press **Deploy**. (`scripts/deploy-heldout-smoke.mjs` does exactly this and shows the clicks.)
- Chrome or Edge with DevTools open on the **Network** tab (Preserve log on) for every part. When something fails, the failing request, with its status and response, is the most useful thing to send back.

**What to write down for each part:** passed or failed; the exact words the app showed; and, for a failure, the failing request (URL, status, response). Do not paste a token anywhere, including to me.

**Cheap sanity check, once:** while publishing, filter the Network tab by your DLWAY address. You should see only the page's own files and nothing that carries a token or a model. Everything with a token should go to `huggingface.co` or `api.github.com`.

**Clean-up at the end:** delete the test Spaces and repositories; on Hugging Face remove DLWAY under Settings → Connected Apps and delete any token you made; on GitHub delete the test repositories and the token.

---

## 1. The Hugging Face sign-in popup

1. Deployment → open the deployment of your model → **Publish** → the Hugging Face card → **Sign in with Hugging Face**.
2. A popup opens on `huggingface.co`. It must list what DLWAY asks for (your profile, creating repositories, gated repositories) and nothing more.
3. Approve. The popup closes by itself and the card says who you are signed in as.

**Pass:** popup opens (not blocked), consent page lists the three permissions, popup closes, no `?code=` is left in DLWAY's address bar, the card names your account.

**Likely failures**

| What you see | What it means |
| --- | --- |
| Hugging Face's own page says the redirect URI is not registered | The address you opened DLWAY at is not one of the three redirect URLs in the OAuth app. Open DLWAY at one that is. |
| "invalid scope" | The OAuth app's scopes differ from `openid profile contribute-repos gated-repos`. |
| The popup is blocked | Allow popups for the site and press the button again (it must be pressed by hand; a script cannot open it). |
| The popup closes and the card still says "Not connected" | Send me the last requests in the Network tab (the token request to `huggingface.co/oauth/token`). |

Then press **Use a token instead** once, paste a write token, and check that the card names the account and warns if the token cannot publish. Remove it again.

---

## 2. A static Space: create, update, roll back, delete

Static Spaces are free.

1. **Create.** On the Hugging Face card choose a name (`dlway-test-flowers`) → **Publish**. Wait for the progress to finish. You get two addresses: the Space page `https://huggingface.co/spaces/<you>/dlway-test-flowers` and the live site `https://<you>-dlway-test-flowers.hf.space`. Open the live site: the form should answer.
2. **The large files question.** On the Space page open Files and look at `model/` (the weight files, `*.bin`). A new static Space tracks `*.bin` with Git LFS. The fake Hugging Face used in testing answered "regular" to every file, so this is the first time the real answer is asked. Either way is fine as long as the publish **succeeded** and the live page loads the model. If it failed, the message in DLWAY and the failing request (`…/preupload/main` or an `lfs` request) are what I need; the likely fix is small (commit a `.gitattributes` without that rule, since the shards are 4 MB or less).
3. **Update.** App tab → change the title → Publish tab → **Publish** again. A second release appears under Releases and the Space page shows a new commit; hard-refresh the live site and the title has changed.
4. **Roll back.** Under Releases press **Roll back to this** on the earlier one. The live site shows the old title.
5. **Delete.** Press **Unpublish** on the card. There are two honest outcomes and I need to know which one you get:
   - the Space is gone (its page is a 404): `contribute-repos` is enough to delete what DLWAY made;
   - Hugging Face refuses (403): the card says so and gives a link to the Space's own settings page. Delete it by hand there (Settings → Delete this Space). Hugging Face documents `contribute-repos` as "create repositories and reach the ones this app created", and puts deletion under a wider scope, `manage-repos`, so a refusal is the expected result. I do **not** recommend asking for the wider scope.

---

## 3. A model repository

1. Publish tab → **Hugging Face model repository** card → name → **Publish**.
2. Open `https://huggingface.co/<you>/<name>`. Check: the model card is the README and renders; there is no red or yellow metadata warning at the top of the README (Hugging Face validates the front matter, which has never been checked); the files are there; `USAGE.md` explains how to load it.
3. **A bigger model.** To exercise LFS properly, train a model with about 12 MB of weights (in the Explorer a single `tf.layers.dense({inputShape:[1000], units:3000})` is enough), deploy it and publish it to a model repository. Three or more shards go up; at least some are LFS objects. The publish must succeed and the repository must show them.
4. Unpublish as in part 2.

Send back: any metadata warning text verbatim (an unknown licence id is the usual cause), and the LFS result.

---

## 4. A Gradio or Docker Space (paid)

Hugging Face's documentation says a Space that runs code (Gradio, Docker) needs a paid plan, and static ones do not. What happens on **your** account is what is being tested.

1. Targets tab: tick **Gradio app**, **Streamlit app** and **REST API**. Publish tab: the **Hugging Face Space running Python** card shows a notice about the paid plan **before** anything is created. Read it.
2. Choose Gradio → **Publish**.
   - Free account: Hugging Face should refuse to create it, and DLWAY should name the plan in its message and leave nothing behind. That refusal is a pass; send me the exact message.
   - Paid account: the Space is created and builds (a few minutes; the log is on the Space page). Open it and use the form. The build uses the app's own `requirements.txt`; a model that exported to ONNX installs `onnxruntime` and **no TensorFlow**.
3. Repeat for Streamlit and for the API (these are Docker Spaces using the generated `Dockerfile`, port 7860).
4. **A published Keras Space switched to ONNX** (the part never tried on a real Space). Targets → How the model runs → Python → choose **Keras**; publish a Gradio Space. Then choose **ONNX Runtime, where it can**: the Python Space card now says its next release would run on ONNX Runtime. Publish again. Check: the Space rebuilds, its `requirements.txt` no longer lists TensorFlow, the app still answers, and the card's note is gone.

---

## 5. GitHub: a token publish, then Streamlit Community Cloud

**The token.** GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate.

- Repository access: **All repositories** (the repository does not exist yet).
- Repository permissions: **Contents: write**, **Pages: write**, **Administration: write**.
- Expiration: 7 days. Paste it into DLWAY → Settings → **Source Control**.

**GitHub Pages**

1. Publish tab → **GitHub Pages** card → name → **Publish**.
2. It creates a public repository in your account, pushes the site as one commit and switches Pages on. The address is `https://<you>.github.io/<name>/`. The first build takes a minute or two: a 404 for the first minute is normal, a 404 after five is not.
3. Publish a second time with a change and confirm the site updates (one new commit, not a second repository).

If GitHub refuses, the message names the permission that is missing.

**Streamlit Community Cloud** (Streamlit has no way to create an app from outside its own page, so the last step is yours)

1. Publish tab → **Streamlit Community Cloud** card → name → **Publish**. This pushes the Streamlit app to a public repository (no Pages).
2. Go to `https://share.streamlit.io` → **Create app** → **Deploy a public app from GitHub** → paste the repository address the card shows → main file `streamlit_app.py` → **Deploy**.
3. Watch the build log. Three things to report: how long the build and the first start took; whether it fits Streamlit's memory limit (the app is ONNX-based, so it should; a TensorFlow-based one may not); and whether the form answers.
4. If it fails on the Python version, open Advanced settings and choose 3.12.

---

## 6. A Hugging Face model's page, on a real Space and a phone

1. Deployment → **+ New** → **A Hugging Face model** → pick a small model for a task you can judge by eye: sentiment (`Xenova/distilbert-base-uncased-finetuned-sst-2-english`), zero-shot (`Xenova/nli-deberta-v3-xsmall`), or speech (`Xenova/whisper-tiny.en`).
2. Publish it to a static Space (same card as part 2).
3. Open the live `….hf.space` address **on your phone** (mobile data, not your Wi-Fi, for a fair first load). Check:
   - the first visit downloads the model and says so; how long it takes;
   - the form is usable with a thumb (nothing cut off, the keyboard does not hide the answer);
   - it answers, and says whether it ran on WebGPU or WebAssembly (the preview and the Checks tab say what to expect);
   - for speech: the microphone permission is asked for and the recording is transcribed. Test it on the `.hf.space` address itself **and** inside the Space's page on `huggingface.co` (which embeds yours in a frame; the frame must allow the microphone);
   - "Add to home screen" installs it, and it opens offline after one visit.
4. Write down the phone, the OS version and the browser (Android Chrome, iOS Safari…).

---

## 7. The publish step in a real pipeline

This is the case phase 8 exists for. Do it in this order; each step needs the one before.

**a. Attended, signed in.**

1. Pipelines → **Templates** → **Retrain a model and keep a live page up to date**. Pick the dataset, a saved model graph and the deployment you already published (part 2). **Create**.
2. Press **Run**. Watch read → split → train → evaluate → gate → publish. The gate must pass for anything to be published.
3. Check: the run is "succeeded"; the Space has a new commit; the deployment now follows the new model (the "newer model" banner is gone); the live site still answers.
4. To see a **rejected** candidate: edit the gate so it cannot pass (an impossible accuracy), run again. The run ends "gated", nothing is published, the live site is unchanged.

**b. Attended, sign-in run out.**

1. Publish tab → Hugging Face card → **Sign out** (or wait the 8 hours a sign-in lasts).
2. Run the pipeline again. When it reaches the publish step a dialog asks you to **Sign in with Hugging Face**.
3. Press the button. The popup opens (that click is what lets the browser open it), you approve, the run carries on and publishes. Closing the dialog instead should end the run with a clear reason.

**c. Unattended, with a pasted token.** This is the one that matters most.

1. Publish tab → **Use a token instead** → paste a write token. Confirm there is **no** sign-in left (the card says "Using a token").
2. Pipeline → Run panel → **Schedule** (it is offered once the pipeline has been run, which publishes it) → **On a schedule** → **How often**: the shortest interval offered, or **Custom schedule…** with `*/10 * * * *`.
3. **Leave the Studio tab open** (scheduled runs happen only while it is open; the scheduler checks every 30 seconds) and do not touch it.
4. After the first tick: History shows a scheduled run that succeeded, and the Space has a commit made while you were not looking.
5. Then press **Remove the token** and let the next scheduled run happen: it should stop at the publish step with a message saying to paste a token or sign in, and leave the live page as it was.
6. Turn the schedule off.

Send back: for each of a, b, c, the History entry's status and the text of any failure, plus a screenshot of the dialog in b.

---

## 8. `docker build`

Docker Desktop is installed here but its engine is not running, and the C: drive is nearly full (Docker keeps its images there by default; the images are a few hundred MB for the ONNX apps, several GB for a TensorFlow one). If you want to do it:

1. Start Docker Desktop and wait for "Engine running".
2. Targets tab → tick **Streamlit app** → **Download** → unzip.
3. In the folder: `docker build -t dlway-test .` then `docker run --rm -p 7860:7860 dlway-test` and open `http://localhost:7860`. The form should answer.
4. Same for the **REST API** target: `docker run --rm -p 8000:8000 dlway-test-api`, then `curl http://localhost:8000/healthz` should say `{"status":"ok",…}` and `http://localhost:8000/docs` shows the request type.

Send back the last 20 lines of a failing build.

---

## 9. Other browsers

The browser smokes only ran in Edge. For each of Chrome, Firefox and Safari (desktop), and the phone browsers you have:

1. Sign in (part 1) and publish a static Space (part 2).
2. Open the deployment's preview and use the form; open the Checks tab and wait for the checks that run in the preview to pass.
3. Open the live Space.
4. In Targets, switch **How the model runs** to ONNX Runtime Web (it needs the gate to pass in your browser) and use the page again.

What to look for: the sign-in popup (Safari is the strictest about popups), the sandboxed preview frame, the camera dialog for a picture model, and WebGPU versus WebAssembly.

---

## Two things that were done for you

- **ONNX files from `torch.onnx.export` and `skl2onnx`** were run on 17 October with the real tools (see the plan, phase 7 follow-up). To try your own: export with `torch.onnx.export(model, example, "m.onnx", input_names=["input"], output_names=["logits"], dynamic_shapes=…, external_data=False)` (PyTorch's default exporter writes a larger model's weights beside the file, which one file cannot carry), or `skl2onnx.to_onnx(model, X[:1], options={id(model): {"zipmap": False}})` (the default ZipMap output cannot run). Bring the file in with Deployment → **+ New** → **A model file**.
- The Python apps for Hugging Face models were run for real (34 apps, all 14 tasks).
