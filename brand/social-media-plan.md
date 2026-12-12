# DLWAY social media launch plan

How to launch the trailer and DLWAY on each platform: which file to post, the settings, ready-to-paste copy, which subreddits, and a three-week calendar.

Platform rules and features change often. Where this plan says "check", look at the current rules before posting. For Reddit, always read the subreddit's sidebar and pinned posts first.

---

## 1. What you are posting

All files are in `brand/Trailer-social/`.

| File | Use it for |
| --- | --- |
| `dlway-trailer-social-16x9.mp4` | YouTube, X, LinkedIn (desktop-heavy audiences), Product Hunt, website |
| `dlway-trailer-social-9x16.mp4` | Instagram Reels, TikTok, YouTube Shorts, Stories |
| `dlway-trailer-social-4x5.mp4` | LinkedIn feed, Instagram feed, Facebook feed (takes the most space in a mobile feed) |
| `dlway-trailer-social.srt` | Caption file for the 16:9 video (YouTube, LinkedIn, X where offered) |
| `dlway-trailer-social-thumbnail.jpg` | YouTube thumbnail (1280×720) |
| `dlway-trailer-social-cover-9x16.jpg` | Cover frame for Reels and TikTok |

All three videos are 46 seconds long, 30 fps, with sound mastered to -14 LUFS. The 9:16 and 4:5 versions have captions burned in. Most people scroll with the sound off, so prefer those on mobile-first platforms.

---

## 2. Before you post anything

1. **Decide the "free" wording.** The trailer says "Free at dlway.org". The pricing page is switched off because pricing has not been decided, and the licence makes DLWAY free for **non-commercial** use, while businesses need a licence. In posts, write "free for non-commercial use", or simply "free to try", until pricing is settled.
2. **Never call DLWAY "open source".** It is source-available. Saying "open source" invites justified pushback on Reddit and Hacker News. Say "the source is public on GitHub" instead.
3. **Update `brand/dlway-copy.md`.** It still says the Desktop IDE is "in development", but 0.2.0 is out for Windows, macOS and Linux.
4. **Set up the profiles** with the copy in `brand/dlway-copy.md` (bio, links, banner art in `brand/extracted artwork/`). Use the same handle everywhere if you can (`@dlway` or `@dlwayhq`).
5. **Tag every link with UTM parameters** so you can see in analytics which platform brought people:

   | Platform | Link |
   | --- | --- |
   | LinkedIn | `https://dlway.org/?utm_source=linkedin&utm_medium=social&utm_campaign=launch` |
   | X | `https://dlway.org/?utm_source=x&utm_medium=social&utm_campaign=launch` |
   | YouTube | `https://dlway.org/?utm_source=youtube&utm_medium=video&utm_campaign=launch` |
   | Instagram | `https://dlway.org/?utm_source=instagram&utm_medium=social&utm_campaign=launch` (link in bio) |
   | TikTok | `https://dlway.org/?utm_source=tiktok&utm_medium=social&utm_campaign=launch` (link in bio) |
   | Reddit | `https://dlway.org/?utm_source=reddit&utm_medium=social&utm_campaign=launch` |
   | Hacker News | `https://dlway.org` (plain: HN readers distrust tracking links) |
   | Product Hunt | `https://dlway.org/?utm_source=producthunt&utm_medium=launch&utm_campaign=launch` |

   For the desktop app, link `https://dlway.org/download` with the same parameters. Downloads are counted on `/admin/downloads`.
6. **Have answers ready** for the questions that will come up:
   - Is it open source? No: source-available, free for non-commercial use.
   - Where does my data go? Nowhere: it stays on your machine.
   - How is this different from Colab or Jupyter?
   - Does training really run on my GPU? In the browser through WebGPU, and natively with PyTorch in the desktop app.
   - Who built it? Two data science students.
   - How do you make money? The honest answer is that pricing has not been decided yet.
7. **Block time to reply.** On launch days, answer every comment within the first few hours. Replies matter more for reach on every platform below than the post itself.

---

## 3. Platform by platform

### LinkedIn (start here: your professional network is the warmest audience)

- **Where:** the company page **and** both founders' personal profiles. Personal posts usually reach far more people than company pages. Post from your own profile and tag the page.
- **File:** `dlway-trailer-social-4x5.mp4`, uploaded natively (not as a YouTube link).
- **Settings:** in the video upload, add `dlway-trailer-social.srt` as captions if LinkedIn offers it for the 4:5 file (the 4:5 already has captions burned in, so this is optional). Use the thumbnail as the cover if asked.
- **Link:** many people put the link in the first comment rather than the post, because posts with outside links are widely reported to reach fewer people. Either way works.
- **When:** Tuesday to Thursday, morning in your audience's time zone.

Copy (founder's personal post):

```
For the last year, the two of us have been building DLWAY: a place to do the whole machine learning job without leaving one browser tab.

Bring in data from files, databases, Kaggle or Hugging Face. Clean it, build a model on a visual canvas or in code, train it on your own GPU, make a dashboard, and package the result. Python, TensorFlow.js and DuckDB all run on your own machine, so your data never has to leave it.

Today we are also releasing the desktop app for Windows, macOS and Linux, with your own Python environments and PyTorch on your NVIDIA GPU.

It is free for non-commercial use, and it is early, so there are rough edges. If something breaks or is missing, tell us: every report gets read.

Try it: link in the first comment.

#MachineLearning #DataScience #Python #BuildInPublic
```

Company page: repost the founder's post with one line on top, or post the same video with a shorter version of the copy above.

### X (Twitter)

- **File:** `dlway-trailer-social-16x9.mp4`.
- **Settings:** add the `.srt` captions if the composer offers it. Pin the post to the profile.
- **Format:** a short thread. The first post carries the video, and the link goes in the last post.

```
1/ We built a machine learning workspace that runs in one browser tab.

Data → cleaning → model → training on your own GPU → dashboard → deployment. Nothing to install, and your data stays on your machine.

This is DLWAY 👇 [video]

2/ Python (Pyodide), TensorFlow.js and DuckDB run locally in the browser. Training uses your own GPU through WebGPU: no cloud bill, no notebook session timing out mid-run.

3/ Build models on a visual canvas or in code: they stay in sync. Then package them for the browser or a server, with checks before you ship.

4/ New today: DLWAY Desktop for Windows, macOS and Linux, with your own Python, PyTorch on NVIDIA GPUs and large files read straight from disk.

5/ Free for non-commercial use. Built by two data science students; it is early, so please tell us what breaks.

https://dlway.org/?utm_source=x&utm_medium=social&utm_campaign=launch
```

Hashtags on X: at most one or two (`#MachineLearning`, `#buildinpublic`), or none.

### YouTube (main video and Shorts)

**Main upload** (`dlway-trailer-social-16x9.mp4`):

| Setting | Value |
| --- | --- |
| Title | `DLWAY: data to deployed model, in one browser tab` |
| Thumbnail | `dlway-trailer-social-thumbnail.jpg` |
| Subtitles | upload `dlway-trailer-social.srt` (Subtitles → Upload file → With timing), English |
| Audience | No, it's not made for kids |
| Category | Science & Technology |
| Visibility | Public, or Scheduled for launch day |
| End screen | a Subscribe element and a link to the channel's next video, from 0:40 |
| Chapters | none: YouTube needs every chapter to be at least 10 seconds long, and the trailer's chapters are shorter |
| Tags | machine learning, deep learning, data science, python, tensorflow.js, duckdb, webgpu, no code ml, ml workspace, local first |

Description:

```
DLWAY is a machine learning workspace that runs in your browser, on your own hardware.

Bring in data from files, databases, Kaggle or Hugging Face. Clean and profile it, build a model on a visual canvas or in code, train it on your own GPU and watch it learn, turn the results into dashboards, and package the model for the browser or a server. Python, TensorFlow.js and DuckDB run on your machine, so your data stays with you.

Web Studio: https://dlway.org/?utm_source=youtube&utm_medium=video&utm_campaign=launch
Desktop app for Windows, macOS and Linux: https://dlway.org/download?utm_source=youtube&utm_medium=video&utm_campaign=launch

Free for non-commercial use. Built by two data science students. Feedback: support@dlway.org
```

**Shorts:** upload `dlway-trailer-social-9x16.mp4` as a separate video with the title `ML in one browser tab, nothing to install #shorts`. Captions are burned in, so turn off automatic captions if YouTube adds them.

### Instagram

- **Reel:** `dlway-trailer-social-9x16.mp4`, cover `dlway-trailer-social-cover-9x16.jpg`. Keep "Also share to feed" on. Captions are burned in, so turn off auto-generated captions so they do not appear twice.
- **Feed post (another day):** `dlway-trailer-social-4x5.mp4`.
- **Link:** put the UTM link in the bio (Instagram captions do not make links clickable) and write "link in bio".
- **Hashtags:** three to five that fit, at the end of the caption.

```
Your whole machine learning workflow, in one browser tab.

Data in, cleaned, modelled, trained on your own GPU, shipped. Nothing to install, and your data stays on your machine.

DLWAY: free for non-commercial use. Link in bio.

#machinelearning #datascience #python #deeplearning #coding
```

### TikTok

- **File:** `dlway-trailer-social-9x16.mp4`, cover `dlway-trailer-social-cover-9x16.jpg`.
- **Settings:** turn off auto captions (they are burned in), allow comments, and keep the post's sound as it is. Do not add a trending track over the voiceover.
- **Link:** in the bio.
- **What works there:** the trailer is a fine first post, but TikTok rewards people more than polish. Follow it with short face-to-camera clips, such as "we're two students who built…", or a 20-second screen recording of training a model.

```
we built a machine learning workspace that runs in one browser tab 🧠 nothing to install, your data stays on your laptop. free for non-commercial use, link in bio #machinelearning #datascience #python #coding #studentlife
```

### Reddit

Reddit is the best place for honest feedback and the easiest place to get banned. The rules for all of it:

- **Read each subreddit's rules first.** Many allow self-promotion only in a weekly thread or on one day of the week.
- **Post from your own long-standing account,** and say plainly that you built it ("I'm one of the two people building this").
- **Never ask anyone to upvote,** and never use a second account to comment. Reddit detects both and bans for them.
- **One or two subreddits a day,** with the post written for that community. The same post pasted into ten subreddits at once trips the spam filters.
- **Text posts** with a screenshot or GIF usually do better in technical subreddits than a bare video or link. Put the link in the text.
- **Stay in the thread** for the first few hours and answer everything, especially the criticism.

Where to post (check each one's current rules):

| Subreddit | Fit | How to post |
| --- | --- | --- |
| r/SideProject | made for sharing projects | Video or text post. A good first post. |
| r/learnmachinelearning | learners: DLWAY's visual builder and zero install suit them | Frame it as a learning tool. Use the project flair if there is one. |
| r/webdev | developers interested in how it is built | Self-promotion only on **Showoff Saturday**. Talk about the tech: Next.js, WebAssembly, DuckDB-WASM, WebGPU. |
| r/Python | Python in the browser through Pyodide, Python environments in the desktop app | Use the **Showcase** flair and its required sections: What My Project Does, Target Audience, Comparison. |
| r/MachineLearning | researchers, strict moderation | Only with a substantive technical post tagged `[P]`, such as how training runs in the browser and the benchmarks. No marketing tone. Better in week 2 or 3, with a write-up. |
| r/deeplearning | practitioners | A project post focused on the model builder and training. |
| r/tensorflow | TensorFlow.js users | "Training TF.js models on WebGPU in a full workspace". |
| r/DuckDB | DuckDB users | How DuckDB-WASM powers the Data Hub. A technical angle only. |
| r/LocalLLaMA | local AI | Only about the desktop agent running on local models through Ollama. Skip it otherwise. |
| r/coolgithubprojects | GitHub projects | Needs the GitHub link (the repositories are public). Do not call it open source. |
| r/indiehackers, r/EntrepreneurRideAlong | founders | The story of building it as students: what you learned, not an ad. |
| r/datascience, r/dataengineering | large, strict about self-promotion | Do not post the launch. Take part in discussions, and mention DLWAY only where it genuinely answers a question. |
| r/opensource | **do not post** | DLWAY is not open source under that community's definition. |

Text post template (adapt per subreddit):

```
Title: I built a machine learning workspace that runs entirely in the browser: data prep, model building, GPU training and deployment

Hi all, I'm one of two data science students building DLWAY. We got tired of moving data between a notebook, a BI tool, Kaggle and a paid cloud GPU, so we put the whole chain in one browser tab:

- bring data in from files, databases, Kaggle or Hugging Face
- clean and profile it in a visual prep tool
- build a model on a canvas or in code (they stay in sync)
- train it with TensorFlow.js on your own GPU (WebGPU) and watch the curves live
- make dashboards and package the model for the browser or a server

Python runs through Pyodide and SQL through DuckDB-WASM, all locally, so nothing is uploaded. There is also a desktop app (Windows, macOS, Linux) with native Python and PyTorch on NVIDIA GPUs.

It is free for non-commercial use and the source is public. It is early: I'd really like to hear what is confusing, slow or missing.

Link: https://dlway.org/?utm_source=reddit&utm_medium=social&utm_campaign=launch
```

### Hacker News (Show HN)

- **Title:** `Show HN: DLWAY – ML workspace in the browser (DuckDB-WASM, Pyodide, WebGPU)`, under 80 characters.
- **Link:** `https://dlway.org`.
- **When:** a weekday morning, US Eastern time.
- **First comment, posted right away:** who you are, why you built it, how it works technically (the WebGPU training, DuckDB-WASM, Pyodide, how data stays local), what does not work yet, and that it is source-available (link the licence). HN readers ask about the licence and about privacy first.
- **Do not** ask anyone to upvote or comment: HN penalises it. Stay in the thread all day.

### Product Hunt

- **Prepare:** a maker account for both of you, the gallery (the thumbnail plus 3–5 screenshots of the Studio), the 16:9 trailer as a YouTube link, a tagline (60 characters at most), and a description.
- **Tagline:** `Data to deployed model, in one browser tab`.
- **Launch:** it starts at 00:01 Pacific time. Post the maker's first comment immediately, and reply to everyone through the day.
- **Do not** launch on the same day as Show HN. Spread them a few days apart, so you can give each one your full attention.

### Write-ups (Dev.to, Hashnode, Medium, your own blog)

One technical article brings steady traffic for months. Some topics that suit the audiences above:

- How we run DuckDB, Pyodide and TensorFlow.js in one browser tab
- Training neural networks on WebGPU: what works and what does not
- Building a local-first ML tool: keeping user data off our servers

Embed the 16:9 trailer at the top, and link back to dlway.org with UTM parameters.

### Communities and Discords

Share only in the "showcase" or "projects" channels of communities you already take part in, such as Python, ML, data science, DuckDB, or your university's societies. Universities are a strong audience: DLWAY works on locked-down lab computers where nothing can be installed. Offer a short demo to a student society or a course.

---

## 4. Calendar

**Week 1: launch**

| Day | Post |
| --- | --- |
| Mon | YouTube main video and Shorts (so there is a link to share); profiles finished |
| Tue | LinkedIn: both founders and the company page |
| Wed | X thread; r/SideProject |
| Thu | Instagram Reel; TikTok; r/learnmachinelearning |
| Fri | Show HN; r/Python (Showcase) |
| Sat | r/webdev (Showoff Saturday) |
| Sun | Rest; reply to everything |

**Week 2: depth**

| Day | Post |
| --- | --- |
| Tue | Product Hunt launch |
| Wed | First technical write-up; share it on LinkedIn and X |
| Thu | r/deeplearning or r/tensorflow, with a technical angle |
| Fri | Instagram feed post (4:5); a TikTok screen recording |

**Week 3: follow-up**

| Day | Post |
| --- | --- |
| Tue | "What we learned from launch week": LinkedIn and r/indiehackers |
| Wed | r/MachineLearning `[P]` with the technical write-up |
| Thu | A short tutorial video: train a model on the Telco churn dataset in under two minutes |
| Fri | Feature the first changes made because of feedback ("you asked, we built") |

After week 3, aim for two or three posts a week: a short screen-recorded feature clip, a tip, a release note, a user's project (with their permission).

---

## 5. Measuring it

- **Website visits by source:** the UTM parameters, in the site analytics.
- **Desktop downloads by platform:** `/admin/downloads`.
- **Per post:** views, comments and clicks. Comments and saves are the best sign that a platform is worth more effort.
- **Each Friday:** note what worked, drop the weakest platform, and double down on the strongest.

## 6. Things to avoid

- Calling it open source, or promising features that are not built.
- Asking for upvotes anywhere, or using several accounts.
- Posting the same text everywhere on the same day.
- Arguing with critics: thank them, fix what they found, and say so publicly when it is fixed.
- Claiming it is free for businesses before pricing is decided.
