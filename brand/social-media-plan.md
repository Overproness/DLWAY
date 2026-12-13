# DLWAY social media plan: LinkedIn, X, Hacker News and Reddit

What to post, where, with which picture and link, how to set up each profile, and how to see what worked. Written 12 December 2026.

**How sure each rule is.** Platform rules are marked by where they come from:
- **(official)**: read on the platform's own help or rules page. The source is linked in section 10.
- **(reported)**: from third-party summaries of a subreddit's rules, because Reddit blocks automated reading of its rule pages. Read the subreddit's sidebar and pinned posts before posting there.
- **(unverified)**: nothing reliable found. Read the rules first.

Nothing below claims more about DLWAY than the website, the licence files and the code already say.

---

## 1. The message

**DLWAY runs in your browser at dlway.org, or as a desktop app for Windows, macOS and Linux. It is the same Studio either way.**

Both are available now. Never write that the desktop app "is coming", "is launching" or "is being released". Say "you can use it in your browser or download the desktop app".

| Say | Why it is true |
| --- | --- |
| "Data to deployed model, in your browser or on your desktop." | The web Studio is live at dlway.org, and DLWAY Desktop 0.2.0 is published for Windows, macOS (Apple silicon and Intel) and Linux (.deb, .rpm, Arch, AppImage). |
| "Prepare data, build and train models, make dashboards and ship them in one place." | The Studio's modules: Data Hub, PrepFlow, Model Builder, Dashboard, Deployment. |
| "Python, SQL and training run on your own machine." | Browser: Pyodide, DuckDB-WASM, TensorFlow.js on WebGPU. Desktop: your own Python, native DuckDB, PyTorch on NVIDIA GPUs. |
| "Your data stays on your machine." | Local-first; the privacy page explains what is sent and how to check it. |
| "Every line of the source is on GitHub." | github.com/Overproness/DLWAY (web) and github.com/Overproness/DLWAY-IDE (desktop) are public. |
| "Source-available, free for non-commercial use." | `LICENSE.md`: the DLWAY Community License. |
| "Built by two data science students." | `brand/dlway-copy.md`. |

| Do not say | Why |
| --- | --- |
| "Open source" | The licence limits commercial use, so it is not open source by the OSI definition. On Hacker News and Reddit this is the first thing people check, and the post turns into an argument. Use the public-source angle instead (section 1.1). |
| "Free" with no qualifier | Pricing is not decided (the pricing page is switched off), and the licence covers non-commercial use. Say "free for non-commercial use". |
| "No sign-up" for the web Studio | dlway.org/studio sends new visitors to /login: the web Studio needs an account. The desktop download needs no account. |

### 1.1 Using the public source to win users

The code being public is the strongest trust signal you have. Use it everywhere:

- Link the GitHub repositories in every technical post, and ask for issues and stars, not just visits.
- "Read what it sends": the privacy page and the code let anyone check that data stays local.
- Contributions are welcome under the CLA (`CLA.md` in both repos).
- r/coolgithubprojects (section 7) exists for exactly this.

---

## 2. Assets

| File | Use it for |
| --- | --- |
| `brand/Trailer-social/dlway-trailer-social-16x9.mp4` | The trailer: 47 s, 1920×1080, with voiceover. LinkedIn, X and Reddit video posts. |
| `brand/Trailer-social/dlway-trailer-social.srt` | Captions for the trailer, where the platform accepts a caption file. |
| `brand/Trailer-social/dlway-trailer-social-thumbnail.jpg` | Cover image or thumbnail for the trailer. |
| `brand/social/artwork/x-header-1500x500.png` | X header |
| `brand/social/artwork/x-avatar-400x400.png` | X profile photo |
| `brand/social/artwork/reddit-avatar-256x256.png` | Reddit avatar |
| `brand/social/artwork/reddit-banner-1920x384.png` | Reddit profile banner |
| `brand/social/artwork/post-1-launch-1600x900.png` | Launch posts: both ways to use DLWAY |
| `brand/social/artwork/post-2-workflow-1600x900.png` | "The whole workflow" posts |
| `brand/social/artwork/post-3-under-the-hood-1600x900.png` | Technical posts: browser stack versus desktop stack |
| `brand/social/artwork/post-4-privacy-1600x900.png` | Privacy and local-first posts |
| `brand/social/artwork/post-5-source-1600x900.png` | "The source is on GitHub" posts |

Re-make the artwork with `python3 brand/social/make-artwork.py`, after editing its text.

**Real screenshots.** For Reddit and Hacker News, people trust real screenshots of the running app more than artwork. Before launch week, take 4–5:
- the Data Hub with a dataset open
- the PrepFlow canvas
- the Model Builder canvas next to its generated code
- a training run with live curves
- a dashboard
- the desktop app on Windows or macOS

A 20–30 second screen recording of training a model is worth more on Reddit than any banner.

---

## 3. Tracking: short links and what the admin panel shows

Every link in a post goes through a short link, so each post is counted on its own:

```
https://dlway.org/go/<source>/<campaign>/<post>            → the home page
https://dlway.org/go/<source>/<campaign>/<post>?to=download → the download page
```

- **Sources:** `x`, `linkedin`, `reddit`, `hn` (a fixed list, so a typo cannot create a new one).
- **Campaign and post:** any short word of yours, such as `launch`, `thread`, or `r-python`.

A short link:
- counts the click (source, campaign and post only)
- sends the visitor on with `utm_source`, `utm_medium`, `utm_campaign` and `utm_content` in the address
- credits the visit, and any signup or download in the next hour, to that post

Browsers sending Do Not Track or Global Privacy Control are not counted, as the privacy page says.

**Where to look** (admin panel, top right: pick the date range):

| Page | Section | What it tells you |
| --- | --- | --- |
| Traffic | Channels | Visits from social networks, AI assistants, search, other sites and direct |
| Traffic | AI assistants | Visits from links in ChatGPT, Perplexity, Claude, Gemini, Copilot and others: recognised by the referring site, or by the `utm_source=chatgpt.com` tag ChatGPT adds to its links |
| Traffic | Campaigns | `source / medium / campaign / post`: one row per post |
| Traffic | Where visits came from | Referring sites, with `hackernews`, `reddit`, `x`, `linkedin` grouped |
| Signups | Where signups came from, Signups by channel | Which post or channel brought accounts |
| Downloads | Where downloads came from | Desktop downloads by channel and source |
| Downloads | Short link clicks | Clicks per post, even from visitors whose analytics is off |

Hacker News visits need no short link. HN readers distrust tracking links, so post the plain address; the referrer is still recorded as `hackernews`.

**The links for this plan** (they work once this change is deployed):

| Where | Link |
| --- | --- |
| X profile website | `https://dlway.org/go/x/profile` |
| X launch thread | `https://dlway.org/go/x/launch/thread` and `https://dlway.org/go/x/launch/thread?to=download` |
| X later posts | `https://dlway.org/go/x/week2/<post>`, e.g. `week2/privacy` |
| LinkedIn founder posts | `https://dlway.org/go/linkedin/launch/founder-1`, `.../founder-2` |
| LinkedIn follow-ups | `https://dlway.org/go/linkedin/week2/<post>` |
| Reddit | `https://dlway.org/go/reddit/launch/r-<subreddit>` (e.g. `r-sideproject`) |
| Reddit profile | `https://dlway.org/go/reddit/profile` |
| Hacker News | `https://dlway.org/download` (plain) |

---

## 4. Profile setup

### 4.1 X

**Specs (official):**
- profile photo 400×400, JPEG, GIF or PNG under 2 MB
- header 1500×500; about 60 px at the top and bottom may be cropped on some screens
- bio up to 160 characters

| Field | Value |
| --- | --- |
| Name | `DLWAY` |
| Handle | `@dlway` if free, else `@dlwayhq` or `@dlway_ml` |
| Profile photo | `x-avatar-400x400.png` |
| Header | `x-header-1500x500.png`: the text sits right of centre, clear of the profile photo that X lays over the lower left |
| Bio (137 characters) | `Data to deployed model, in your browser or on your desktop (Windows, macOS, Linux). Source on GitHub. Built by two data science students.` |
| Location | your city, or `Pakistan` |
| Website | `https://dlway.org/go/x/profile` (X shows it shortened) |
| Pinned post | the launch thread (section 5.2) |

Both founders should also post from their personal accounts and link @dlway in their bios. People follow people.

### 4.2 Reddit

Post from the founders' **personal** accounts, not a brand account. Reddit trusts people, and disclosing "I built this" is expected (reported, many subreddits).

Many subreddits automatically remove posts from new or low-karma accounts (reported; the thresholds differ per subreddit). Spend the week before launch commenting helpfully in the subreddits you will post in.

| Field | Value |
| --- | --- |
| Display name | your name |
| About | `Co-founder of DLWAY, an ML workspace in the browser and on the desktop. Data science student.` |
| Avatar | `reddit-avatar-256x256.png` (256×256 is what most size guides give) |
| Banner | `reddit-banner-1920x384.png`. Guides disagree (1920×384 or 1000×300), so the content is centred to survive either crop. Check the preview in Reddit's upload dialog. |
| Social links | dlway.org via `https://dlway.org/go/reddit/profile`, and the GitHub repository |

### 4.3 Hacker News

HN has no avatar or banner: a profile is a username and a text field.

| Field | Value |
| --- | --- |
| Username | your real name or usual handle. HN asks people not to create accounts routinely: "users should have an identity that others can relate to" (official). |
| about | `Co-founder of DLWAY (https://dlway.org): prepare data, train and ship ML models in the browser or on the desktop. Source: https://github.com/Overproness/DLWAY` |

A new account shows its name in green (official). Comment on other people's posts for a while before your Show HN, so the account is not brand new.

### 4.4 LinkedIn

Posts only (section 5.1). Post from your personal profiles. LinkedIn posts can be up to 3,000 characters (official).

---

## 5. Posts

### 5.1 LinkedIn

**Video:** MP4, 3 seconds to 15 minutes, up to 5 GB, aspect ratio between 1:2.4 and 2.4:1 (official). The 16:9 trailer qualifies.

**Captions:** LinkedIn's help pages do not confirm caption file upload (unverified), so the post text has to carry the message for people watching with the sound off.

**Post 1: launch (founder 1).** Attach the trailer. Put the link in the first comment.

```
Two of us have been building DLWAY: one place to do the whole machine learning job.

Bring data in from files, databases, Kaggle or Hugging Face. Clean and profile it, build a model on a visual canvas or in code (they stay in sync), train it on your own GPU, turn the results into dashboards, and package the model for the browser or a server.

You can use it two ways:
→ in your browser at dlway.org, with nothing to install
→ as a desktop app for Windows, macOS and Linux, with your own Python and PyTorch on your NVIDIA GPU

Python, SQL and training run on your own machine, so your data stays with you. Every line of the source is on GitHub, and it is free for non-commercial use.

It is early and there are rough edges. If something breaks or is missing, tell us: we read every report.

Link in the first comment.

#MachineLearning #DataScience #Python
```

First comment: `Try it: https://dlway.org/go/linkedin/launch/founder-1` and `Source: https://github.com/Overproness/DLWAY`

**Post 2: launch (founder 2, a day later).** Image `post-1-launch-1600x900.png`. Your own angle: what you built and what you learned.

```
What I learned building a machine learning workspace that runs in a browser tab:

1. Browsers can do far more than we assume. Python runs through Pyodide, SQL through DuckDB-WASM, and neural networks train on the GPU through WebGPU, all without a server.
2. Some work still belongs on the desktop: big files, your own Python environment, PyTorch on an NVIDIA card. So DLWAY also ships as a desktop app for Windows, macOS and Linux, with the same Studio inside.
3. Keeping data on the user's machine is not a feature you add later. It decides the whole architecture.

DLWAY: data to deployed model, in your browser or on your desktop. Free for non-commercial use, source on GitHub.

Link in the first comment.
```

First comment: `https://dlway.org/go/linkedin/launch/founder-2`

**Week 2 posts** (one per post, Tuesday to Thursday):

| Post | Image | Text (adapt) | Link |
| --- | --- | --- | --- |
| Workflow | `post-2-workflow` | "Most ML work is spread over five tools: a notebook, a prep tool, a BI tool, a dataset site and a rented GPU. DLWAY puts Ingest, Prepare, Build, Train, Visualize and Ship in one project. What would you add?" | `/go/linkedin/week2/workflow` |
| Under the hood | `post-3-under-the-hood` | "The same Studio runs two ways: in the browser on Pyodide, DuckDB-WASM and TensorFlow.js with WebGPU; on the desktop with your own Python, native DuckDB and PyTorch on NVIDIA GPUs. Which would you use?" | `/go/linkedin/week2/stack` |
| Privacy | `post-4-privacy` | "Your datasets, code and models stay on your machine. The AI copilot uses your own provider key. And the code is public, so you can check what it sends." | `/go/linkedin/week2/privacy` |
| Source | `post-5-source` | "Every line of DLWAY is on GitHub. Read it, build it, open an issue. It is source-available and free for non-commercial use." | GitHub link plus `/go/linkedin/week2/source` |

### 5.2 X

**Video:** non-Premium accounts can post videos up to 140 seconds and 512 MB (official). The trailer is 47 seconds.

**Captions:** X's help pages mention adding a .srt file only through Media Studio (official); a caption upload for ordinary posts is not confirmed. The thread text carries the message without sound.

Each post below is under 280 characters, even counting the links in full.

**Launch thread** (pin post 1):

```
1/ We built a machine learning workspace you can use in your browser or on your desktop.

Data in, cleaned, modelled, trained on your own GPU, turned into dashboards and shipped. All in one place.

This is DLWAY 👇
[attach the trailer]
```

```
2/ In the browser at dlway.org: Python runs through Pyodide, SQL through DuckDB-WASM, and training through TensorFlow.js on WebGPU. Nothing to install.
[attach post-3-under-the-hood-1600x900.png]
```

```
3/ On the desktop (Windows, macOS, Linux): the same Studio with your own Python environments, native DuckDB, large files from disk and PyTorch on NVIDIA GPUs.
https://dlway.org/go/x/launch/thread?to=download
```

```
4/ Your data stays on your machine, and the AI copilot uses your own provider key. Every line of the source is on GitHub:
github.com/Overproness/DLWAY
[attach post-4-privacy-1600x900.png]
```

```
5/ Free for non-commercial use. Built by two data science students. It is early, so tell us what breaks.

https://dlway.org/go/x/launch/thread
```

**Weeks 2 and 3** (one a day, each with its image or a short screen recording):

```
Most ML projects hop between 5 tools. DLWAY: Ingest → Prepare → Build → Train → Visualize → Ship, in one project.

In your browser or on your desktop.
https://dlway.org/go/x/week2/workflow
[post-2-workflow]
```

```
Train a neural network on your GPU, in a browser tab: TensorFlow.js on WebGPU, with live loss curves.

Want PyTorch on an NVIDIA card instead? Same Studio, desktop app.
https://dlway.org/go/x/week2/train
[screen recording of a training run]
```

```
Draw the model on a canvas, or write the code. DLWAY keeps the two in sync.
https://dlway.org/go/x/week2/builder
[screenshot: Model Builder with code]
```

```
Every line of DLWAY is on GitHub. Read what it sends, build it yourself, open an issue.

Web: github.com/Overproness/DLWAY
Desktop: github.com/Overproness/DLWAY-IDE
[post-5-source]
```

```
Your data stays on your machine. Python, SQL and training run locally, and the copilot uses your own key.
https://dlway.org/go/x/week2/privacy
[post-4-privacy]
```

```
DLWAY Desktop runs on Windows, macOS (Apple silicon and Intel) and Linux (.deb, .rpm, Arch, AppImage).
https://dlway.org/go/x/week2/desktop?to=download
[screenshot of the desktop app]
```

**Replies:**
- Reply to everyone in the first hours.
- Quote-post people who try it, with their permission.
- Join conversations about notebooks, local ML and WebGPU with something useful, not a link.

### 5.3 Hacker News (Show HN)

**The rules that matter (official):**
- Show HN is for "something you've made that other people can play with". People must be able to try it, "ideally without barriers such as signups or emails". Landing pages and sign-up pages cannot be Show HNs.
- "Please don't ask friends to upvote or comment." HN penalises or bans submissions that do.
- "Please don't post generated text or AI-edited text." **Write the title and the first comment yourselves.** The notes below say what to cover, not what to paste.
- Do not use uppercase or exclamation marks to make a title stand out.

**What to submit:**
- **URL:** `https://dlway.org/download`. The desktop app downloads with no account, which meets the "no signup" point. Say in the first comment that the web Studio needs a free account.
- **Title,** in your own words, starting with "Show HN:". For example: *Show HN: DLWAY – prepare data, train and ship ML models in the browser or desktop*.
- **First comment** (your own words) should cover:
  1. who you are, and why you built it (the five-tool problem)
  2. how the browser version works: Pyodide, DuckDB-WASM, TensorFlow.js on WebGPU, data staying local
  3. what the desktop app adds
  4. that the web Studio needs an account and the desktop app does not
  5. the licence, said plainly: source-available, free for non-commercial use, not OSI open source. Link both GitHub repositories.
  6. what does not work well yet
  7. what feedback you want
- **When:** a weekday. Stay in the thread all day and answer every question, especially the critical ones.
- **Do not** post it more than once. A repost is only acceptable if the first got no attention, and not soon after (official).

### 5.4 Reddit

**The rules for every subreddit:**
- Read the sidebar and pinned posts first.
- Say plainly that you built it.
- Never ask anyone to upvote, and never use a second account.
- Post one or two subreddits a day, each post written for that community.
- Use text posts with the link inside. Attach a real screenshot or a short recording when the subreddit allows media.
- Answer every comment.

Section 7 lists the subreddits with their rules. The posts:

**r/SideProject** (trailer or launch image). The title form "[Project name] - [Short description]" is reported:

```
Title: DLWAY - a machine learning workspace that runs in your browser or on your desktop

Hi! Two of us (data science students) built DLWAY because ML work was spread over a notebook, a prep tool, a BI tool, Kaggle and a rented GPU.

In DLWAY you bring data in (files, databases, Kaggle, Hugging Face), clean it, build a model on a canvas or in code, train it on your own GPU, make dashboards and package the model, all in one project.

- Browser: dlway.org, nothing to install (needs a free account)
- Desktop: Windows, macOS and Linux, with your own Python and PyTorch on NVIDIA GPUs

Data stays on your machine, and the source is on GitHub. Free for non-commercial use.

We'd love blunt feedback: what's confusing, slow or missing?

https://dlway.org/go/reddit/launch/r-sideproject
```

**r/learnmachinelearning** (screenshot of the Model Builder):

```
Title: I built a free (non-commercial) tool for learning ML end to end: visual model builder that writes the code, training you can watch, no setup

As a student I kept losing time on setup before I could learn anything. DLWAY lets you go from a dataset to a trained model without installing anything: build the network on a canvas and it generates the TensorFlow.js code (edit either one, they stay in sync), train on your own GPU and watch the loss curves live, then try the model.

It runs in the browser (free account) or as a desktop app for Windows, macOS and Linux. The source is public on GitHub.

I'm one of the two people building it. Is this useful for learning, and what would make it more useful?

https://dlway.org/go/reddit/launch/r-learnmachinelearning
```

**r/Python** (Showcase flair). The "What My Project Does / Target Audience / Comparison" sections are widely used in Showcase posts (reported): check the flair's requirements.

```
Title: DLWAY: run Python, SQL and model training in one workspace, in the browser (Pyodide) or on the desktop

What My Project Does
DLWAY is a data and ML workspace. In the browser, Python runs through Pyodide and SQL through DuckDB-WASM, so nothing is installed and data stays local. The desktop app (Windows, macOS, Linux) runs your own Python environments instead, with PyTorch on NVIDIA GPUs. Notebooks (.ipynb), data prep, a visual model builder, dashboards and model packaging are in the same project.

Target Audience
Students, researchers and anyone doing ML on their own machine. It is early (v0.2 desktop), usable for real projects, with rough edges.

Comparison
Unlike Jupyter or Colab it covers the whole path (data prep → model → dashboard → deployment) in one place; unlike Colab, compute is your own machine. It is source-available and free for non-commercial use, not open source.

Source: https://github.com/Overproness/DLWAY
Try it: https://dlway.org/go/reddit/launch/r-python
```

**r/webdev.** Only in the **Showoff Saturday** thread or as a Saturday post, as the subreddit's rules say (reported). Focus on how it is built:

```
Title: [Showoff Saturday] A full ML workspace in the browser: Next.js + DuckDB-WASM + Pyodide + TensorFlow.js on WebGPU

Built with Next.js. Data is queried with DuckDB-WASM in a worker, Python runs in Pyodide, and models train with TensorFlow.js on WebGPU. Everything stays in the browser, with OPFS and IndexedDB for storage. The same code also runs inside a Tauri desktop app.

Happy to talk about the hard parts: memory limits, workers, CSP and keeping big libraries off the critical path.

https://dlway.org/go/reddit/launch/r-webdev | source: github.com/Overproness/DLWAY
```

**r/MachineLearning.** Product launches get removed, and there is a periodic self-promotion thread (reported). Post the launch only in that thread. In week 3, a substantive `[P]` post with a technical write-up (for example, measurements of training on WebGPU in the browser against PyTorch on the desktop) can work (reported). No marketing tone.

**r/coolgithubprojects.** For projects hosted on GitHub; self-promotion is allowed (reported):

```
Title: DLWAY – a machine learning workspace that runs in the browser (Pyodide, DuckDB-WASM, TensorFlow.js/WebGPU) or as a desktop app

https://github.com/Overproness/DLWAY
(desktop app: https://github.com/Overproness/DLWAY-IDE)
Source-available, free for non-commercial use.
```

**r/LocalLLaMA.** Only about the desktop app's agent, which can work with local models through Ollama. Self-promotion is limited to about 10% of your activity, and affiliation must be disclosed (reported). Skip it unless you have that angle to show.

**r/dataengineering.** Self-promotion at most once a month, with the affiliation disclosed (reported). A post about DuckDB-based data preparation in the browser fits better than a launch post.

**r/datascience.** Low tolerance for promotion (reported). Do not post the launch. Answer questions where DLWAY is genuinely the answer, and disclose that you built it.

**r/deeplearning, r/tensorflow, r/selfhosted.** Rules not found (unverified). Read the sidebars before deciding.

**r/opensource.** Not recommended. DLWAY's licence restricts commercial use, which most of that community does not consider open source, so a post there turns into a licence argument.

---

## 6. Calendar

| Day | LinkedIn | X | Reddit | Hacker News |
| --- | --- | --- | --- | --- |
| Week 0 (before) | Profiles tidy | Profile set up; follow people in ML and data | Comment helpfully in target subreddits | Comment on a few threads |
| W1 Mon | | | | |
| W1 Tue | Founder 1 launch post | Launch thread (pin it) | | |
| W1 Wed | Founder 2 post | Reply day | r/SideProject | |
| W1 Thu | | Workflow post | r/learnmachinelearning | Show HN |
| W1 Fri | | Train post | r/Python (Showcase) | stay in the thread |
| W1 Sat | | | r/webdev Showoff Saturday | |
| W2 Tue | Workflow | Builder post | r/coolgithubprojects | |
| W2 Wed | Under the hood | Source post | r/MachineLearning self-promotion thread | |
| W2 Thu | Privacy | Privacy post | r/dataengineering (if the month's slot is free) | |
| W3 Tue | Source | Desktop post | | |
| W3 Wed | "What we learned from launch week" | Same, as a thread | r/MachineLearning `[P]` with the write-up | |
| W3 Thu | | Fixes made from feedback | Reply in all earlier threads with what you fixed | |

After week 3, aim for two or three posts a week on X, one on LinkedIn, and a Reddit post only when there is something new to show.

---

## 7. Subreddit reference

| Subreddit | Promotion rule | Status | Plan |
| --- | --- | --- | --- |
| r/SideProject | Open to project posts; title like "[Project name] - [Short description]" | reported | Launch, week 1 |
| r/learnmachinelearning | At most about once a week; no paid courses or referral links | reported | Launch, week 1 |
| r/Python | Showcase flair, with the What/Audience/Comparison sections | reported | Launch, week 1 |
| r/webdev | Projects only on Showoff Saturday | reported | Saturday, week 1 |
| r/MachineLearning | Product promotion removed; periodic self-promotion thread; substantive `[P]` posts | reported | Thread in week 2; `[P]` in week 3 |
| r/coolgithubprojects | GitHub projects; self-promotion allowed | reported | Week 2 |
| r/dataengineering | Self-promotion once a month, with disclosure | reported | Week 2, technical angle |
| r/LocalLLaMA | About 10% self-promotion; disclose affiliation | reported | Only with a local-model angle |
| r/datascience | Low tolerance for promotion | reported | Comments only |
| r/deeplearning, r/tensorflow, r/selfhosted | Not found | unverified | Read the sidebar first |
| r/opensource | Not checked | – | Not recommended (licence) |

---

## 8. Answers to the questions that will come

| Question | Answer |
| --- | --- |
| Is it open source? | "The source is public on GitHub and it's free for non-commercial use, but the licence restricts commercial use, so it isn't open source by the OSI definition." |
| Why do I need an account for the web version? | "The web Studio needs a free account. The desktop app doesn't need one." |
| Where does my data go? | "Nowhere: it stays on your machine. The privacy page lists what the site sends, and the code is public so you can check." |
| Does training really run on my GPU? | "In the browser through WebGPU with TensorFlow.js; in the desktop app with PyTorch on NVIDIA GPUs." |
| How is this different from Colab or Jupyter? | "It covers the whole path, from data prep through model, dashboard and packaging, in one project, and compute is your own machine." |
| How will you make money? | "We haven't decided on pricing yet. It's free for non-commercial use." |
| Who are you? | "Two data science students." |

---

## 9. Measuring and adjusting

Each Friday, open the admin panel for the past 7 days:

1. **Traffic → Channels and Campaigns:** which posts brought visits, and whether AI assistants are starting to send people.
2. **Signups → Signups by channel, and Where signups came from:** which posts brought accounts, not just clicks.
3. **Downloads → Where downloads came from, and Short link clicks:** which posts led to desktop downloads.

Put more effort into the platform and type of post that brought signups and downloads, not the one with the most views. Note the result in this file's calendar.

---

## 10. Sources

Official:
- Hacker News: [Show HN guidelines](https://news.ycombinator.com/showhn.html), [guidelines](https://news.ycombinator.com/newsguidelines.html), [FAQ](https://news.ycombinator.com/newsfaq.html)
- X: [customize your profile](https://help.x.com/en/managing-your-account/how-to-customize-your-profile), [profile photo upload](https://help.x.com/en/managing-your-account/common-issues-when-uploading-profile-photo), [videos on X](https://help.x.com/en/using-x/x-videos), [Media Studio](https://help.x.com/en/using-x/media-studio-faqs)
- LinkedIn: [post and share updates](https://www.linkedin.com/help/linkedin/answer/a528176), [video sharing](https://www.linkedin.com/help/linkedin/answer/a548372)

Reported (third-party summaries of subreddit rules; check the sidebar):
- [r/webdev](https://rankhog.com/subreddits/webdev), [r/MachineLearning](https://www.threadotter.com/subreddit-rules/machinelearning), [r/learnmachinelearning](https://www.threadotter.com/subreddit-rules/learnmachinelearning), [r/datascience](https://www.threadotter.com/subreddit-rules/datascience), [r/dataengineering](https://www.threadotter.com/subreddit-rules/dataengineering), [r/coolgithubprojects](https://www.threadotter.com/subreddit-rules/coolgithubprojects), [r/LocalLLaMA](https://rankhog.com/subreddits/localllama), [subreddits that allow self-promotion](https://okara.ai/blog/subreddits-that-allow-self-promotion)
- Reddit image sizes: [Online Optimism](https://onlineoptimism.com/resource/comprehensive-graphic-size-guide-for-reddit/), [Kapwing](https://kapwing.com/resources/how-to-make-a-reddit-profile-banner-with-template), [Postiz](https://postiz.com/tools/reddit-photo-resizer)
