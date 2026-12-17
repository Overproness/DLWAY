# DLWAY SEO guide

How to get dlway.org found, how to read Google Search Console, and how to use the LinkedIn page and GitHub organisation for search. Written on 13 October 2026 for the site as it is now. Google moves its buttons around, so if a label here is not where it says, search the page for the word.

Contents

1. [What to do this week](#1-what-to-do-this-week)
2. [How a page gets into Google, and how long it takes](#2-how-a-page-gets-into-google-and-how-long-it-takes)
3. [Search Console: setting it up](#3-search-console-setting-it-up)
4. [Search Console: the reports, one by one](#4-search-console-the-reports-one-by-one)
5. [Your three "Pages" messages, explained](#5-your-three-pages-messages-explained)
6. [The name: DLWAY, and what Google says about you](#6-the-name-dlway-and-what-google-says-about-you)
7. [On-page SEO: what is in place and what to keep doing](#7-on-page-seo-what-is-in-place-and-what-to-keep-doing)
8. [Content: what to write](#8-content-what-to-write)
9. [LinkedIn and GitHub: how to use them for search](#9-linkedin-and-github-how-to-use-them-for-search)
10. [Other places worth being listed](#10-other-places-worth-being-listed)
11. [Bing, DuckDuckGo and AI assistants](#11-bing-duckduckgo-and-ai-assistants)
12. [Speed: what PageSpeed Insights does and does not mean](#12-speed-what-pagespeed-insights-does-and-does-not-mean)
13. [A routine to follow](#13-a-routine-to-follow)
14. [What changed in the code, and what is still yours to do](#14-what-changed-in-the-code-and-what-is-still-yours-to-do)

---

## 1. What to do this week

In this order. Each step is explained further down.

1. **Pick one address and make everything agree** ([section 5](#one-address-for-the-whole-site)). Today `dlway.org` redirects to `www.dlway.org`, but the site's canonical tags, sitemap, structured data and Google's listing all say `dlway.org`. Those signals disagree, which is the likely source of two of your three Search Console messages. Make `dlway.org` the primary address, `www.dlway.org` a redirect to it, and `dlway.vercel.app` a redirect too (or remove it).
2. **Create a Domain property in Search Console** if you have only a URL-prefix property ([section 3](#3-search-console-setting-it-up)). It covers `http`, `https`, `www` and the bare domain in one place, which is what you need to see where the odd URLs come from.
3. **Open each message under Indexing, Pages, click it, and read the example URLs** ([section 5](#5-your-three-pages-messages-explained)). The two redirect and canonical messages are almost certainly harmless. Write down the URLs, because they tell you which of the causes below applies.
4. **Submit the sitemap** if you have not: `https://dlway.org/sitemap.xml` ([section 3](#3-search-console-setting-it-up)).
5. ~~Paste your profile addresses into `lib/site.ts`~~ Done for X (`x.com/dlwayorg`) and LinkedIn (`linkedin.com/company/145281867`). Instagram and YouTube are there as commented-out lines: uncomment each with its real address once the profile exists. Add a GitHub organisation the same way when there is one.
6. **Fix the privacy page's contact block.** It says `DLWAY, Inc., Remote-first Company`. That line is where Google's AI Overview got "DLWAY, Inc. is a remote-first software company" ([section 6](#6-the-name-dlway-and-what-google-says-about-you)). Say what is true and say what the product is.
7. **Deploy, then request indexing for the home page, `/about` and `/privacy`** with URL Inspection, so Google reads the corrected name and the new structured data sooner.
8. **Set up the LinkedIn page and GitHub organisation properly** ([section 9](#9-linkedin-and-github-how-to-use-them-for-search)) and link both to `https://dlway.org`.
9. **Publish a first blog post.** The blog page is indexable, but with no posts it is a near-empty page that Google may decline to keep ("Crawled, currently not indexed" or a soft 404). A site with no articles also has little for people to link to ([section 8](#8-content-what-to-write)).

---

## 2. How a page gets into Google, and how long it takes

Four stages. Search Console reports on all of them, and each message in the Pages report belongs to one.

| Stage | What happens | Where it goes wrong |
|---|---|---|
| **Discovery** | Google learns a URL exists: from your sitemap, from a link on another page, from a link on another site. | "Discovered, currently not indexed": Google knows the URL and has not fetched it yet. |
| **Crawling** | Googlebot fetches the URL. | "Server error (5xx)", "Blocked by robots.txt", "Not found (404)", "Page with redirect". |
| **Rendering and indexing** | Google runs the page's JavaScript and decides whether the page is worth keeping. | "Crawled, currently not indexed", "Duplicate, Google chose different canonical", "Alternate page with proper canonical tag", "Excluded by noindex tag". |
| **Ranking** | For each search, Google picks and orders pages from the index. | Not a Search Console message: it is the Performance report. |

**Timing, for a site that is a few weeks old.** Expect days to weeks for pages to be crawled and weeks to months for most of them to be indexed. A brand-new domain has no history, so Google is cautious about how much of it to keep. Ranking for your own name ("dlway", "dlway.org") comes first, and comes quickly once the home page is indexed. Ranking for general searches ("train a neural network in the browser") takes months and needs pages that are better than the ones already there and links from other sites.

What you control: whether pages can be fetched, how clearly each one says what it is, how the site links to itself, what other sites say about you. What you do not control: when Google decides to index something, or what its AI Overview writes. You influence both only by making the facts clear, consistent and repeated in several places.

---

## 3. Search Console: setting it up

Search Console is at `search.google.com/search-console`.

### Property type

A property is "the thing Search Console reports on". There are two kinds:

- **Domain property** (`dlway.org`). Covers every protocol and every subdomain: `http://`, `https://`, `www.`, anything else. Verified with a DNS TXT record. **Use this one.** It is the only way to see the stray `www` or `http` addresses behind your messages.
- **URL-prefix property** (`https://dlway.org/`). Covers exactly that prefix. Verified with an HTML file, a meta tag, Google Analytics or Tag Manager. Fine as a second property, but it hides everything outside the prefix.

To add a Domain property: the property picker (top left), Add property, Domain, type `dlway.org`, copy the TXT record Google shows, and add it at wherever your DNS is managed (Vercel, if the domain's nameservers are Vercel's; otherwise your registrar). Then press Verify. DNS can take minutes to hours. Keep the record; removing it un-verifies you.

### Sitemap

Indexing, Sitemaps, enter `sitemap.xml` in "Add a new sitemap", Submit. The status should say **Success** and the count should match the number of pages in the sitemap (71 today: 8 public pages, 37 documentation pages besides the one served at `/docs`, 26 tutorials, and any blog posts). The sitemap is generated by `app/sitemap.ts` and lists only pages that should be indexed. Add a new page to the site and it appears in the sitemap by itself; Google rereads the sitemap on its own schedule.

"Couldn't fetch" on a fresh submission usually clears within a day. If it persists, open `https://dlway.org/sitemap.xml` in a browser and check it loads.

### Add the people who need access

Settings, Users and permissions, Add user. Give your co-founder **Full** access. Search Console emails go to every owner, which is how you saw the indexing notice.

---

## 4. Search Console: the reports, one by one

### Overview

A summary of the other reports. Look at it for trends, then go to the report that moved.

### URL Inspection (the search bar at the top)

The most useful tool when you are building up a new site. Paste any URL on your site.

- **"URL is on Google"** means it is indexed. "URL is not on Google" says why.
- **Test live URL** fetches the page now, as Googlebot, and shows what it got. Then **View tested page** shows the rendered HTML, a screenshot and any JavaScript errors or blocked resources. If the screenshot looks wrong, that is what Google sees.
- **Page indexing** shows the canonical Google chose and the one you declared. If they differ, Google disagrees with you about which URL is the real one.
- **Request indexing** asks Google to crawl the URL soon. It has a small daily limit, and it is a request, not an order. Use it for: the home page, a page you have just published or rewritten, and a page you have just fixed. Do not use it on all of your pages one after the other. It does not make a page rank, and it does not override a "not worth indexing" decision.

### Indexing, Pages

Lists every URL Google knows about, split into **Indexed** and **Not indexed**, and gives a reason for each not-indexed URL. Click a reason to see example URLs. Click an example, then the magnifying-glass (inspect) icon to open it in URL Inspection.

Not every reason is a problem. A healthy site has plenty of "not indexed" URLs by design: redirects, copies, pages you chose to hide. The question for each reason is **"is this a page I wanted in search?"** If not, it is working as intended.

**Validate fix** appears after you fix something Google reported. It asks Google to re-check those URLs and takes days to weeks. Use it only after a real change; for a message that is expected, there is nothing to validate.

### Indexing, Sitemaps

Where you submitted `sitemap.xml`. Shows when it was last read and how many URLs it found.

### Indexing, Removals

Hides a URL from results for about six months while you fix or remove it. This is for things that are leaking and must go now. It does not delete anything, and it is not a way to fix indexing.

### Performance, Search results

What people searched, and what they did. Four numbers:

- **Clicks**: people who came to the site from Google.
- **Impressions**: times your page appeared in a result.
- **CTR** (click-through rate): clicks divided by impressions.
- **Average position**: where you were on the results page. 1 is the top.

Use the tabs under the chart: **Queries** (what people typed), **Pages** (which of your pages), **Countries**, **Devices**, **Dates**. Click a query to filter the pages that ranked for it, or a page to see its queries. Data arrives with a delay of about two days and starts empty: a new site will show a handful of impressions for weeks. That is normal.

What to look for, once there is data:

- **High impressions, low CTR**: you appear but nobody clicks. Rewrite that page's title and description (they are set in `lib/seo.ts` and each page's metadata) to match what people were looking for.
- **Position 8 to 20 for a useful query**: you are nearly there. Improve the page: make it answer the question completely, add internal links to it, link to it from a post.
- **Queries you did not plan for**: a hint of what to write next.
- **Branded queries** (`dlway`, `dlway.org`): your own name. Your first goal is to be the first result for these, and to have the right description.

### Experience, Page experience and Core Web Vitals

Real-user speed and stability data, taken from Chrome users who visited the site. It needs a minimum amount of traffic before it shows anything, so a new site will say "no data available" for a while. The three measures and the "good" thresholds are: **LCP** (how long the main content takes to appear) 2.5 seconds or less, **INP** (how quickly the page responds to a tap or click) 200 milliseconds or less, **CLS** (how much the layout jumps) 0.1 or less. See [section 12](#12-speed-what-pagespeed-insights-does-and-does-not-mean) for how this differs from PageSpeed Insights.

### Enhancements

Appears when Google finds structured data it can use (breadcrumbs, for example). Anything listed with an error needs fixing; "valid" is the goal. Note that Google only shows FAQ rich results for a small set of authoritative sites, so DLWAY's FAQ markup will not produce expandable questions in results. It is still correct, and it helps machines understand the page.

### Links

Who links to you (**External links**: top linking sites, top linked pages) and how your own pages link to each other (**Internal links**). The external links report is how you will see whether LinkedIn, GitHub, a launch post or a directory is sending anything. Links from other sites are the strongest ranking signal you can earn, and the slowest.

### Settings, Crawl stats

How often Googlebot visits, how fast your server answers, and any fetch problems. A sudden drop in crawl requests or a rise in server errors is worth a look.

### Email and alerts

Search Console emails the owners when it finds a new category of problem (that is how you got the indexing notice). Read each one and open the report; do not act on the email text alone.

---

## 5. Your three "Pages" messages, explained

You have these three. Two of them are normal; one needs patience and better pages.

### "Page with redirect" (2 pages)

**What it means.** Google found a URL, fetched it, and the server answered "go to this other URL instead". Google follows the redirect and indexes the destination, and lists the original here. Redirects are fine. This is not an error.

**What the two URLs probably are.** Open the message and read them. For this site the likely candidates are:

- `http://dlway.org/` or `http://www.dlway.org/` (redirected to `https`).
- `https://dlway.org/`, which currently redirects to `https://www.dlway.org/` (see [One address for the whole site](#one-address-for-the-whole-site)).
- `https://dlway.org/studio`. The Studio is behind sign-in, so the site sends signed-out visitors to `/login`. Every "Open Studio" button on the site links to it, so Google finds it.
- A path with a trailing slash such as `/docs/`, which the site sends to `/docs`.

**What to do.** If the URLs are of those kinds, **nothing**: you do not need Validate fix. The redirect is what you want. The only case that needs action is a redirect you did not intend, for example a page you want in search that redirects somewhere else. Do **not** block `/studio` in `robots.txt` to make the message go away: a blocked URL that other sites link to can end up in results as a bare listing with no description, which is worse than a redirect.

### "Alternate page with proper canonical tag" (1 page)

**What it means.** The page says, with a `<link rel="canonical">`, "the real version of me is another URL". Google agreed, indexed the other one, and put this one here. This is how duplicates are meant to be handled, so it is also not an error.

**What the URL probably is.** Most likely a `www.dlway.org` page (whose canonical tag points at `dlway.org`, which then redirects back to `www`), a `dlway.vercel.app` page, or a version of a page with a tracking parameter on the end (`/?utm_source=linkedin`). Each of these serves the page and points at the clean `https://dlway.org/…` address as the canonical. I crawled all 70 URLs in the sitemap and every one returns 200 with a canonical that points at itself, so the site's own pages are not competing with each other.

**What to do.** Nothing, **unless** the URL listed is a page you wanted indexed in its own right. Then it needs its own canonical and its own distinct content.

If the URL is the `www` one, or a `dlway.vercel.app` one, the fix is in Vercel and the environment settings, not in the page code: see [One address for the whole site](#one-address-for-the-whole-site) below.

### One address for the whole site

A site must answer on **one** address. Every other address should redirect to it with a permanent redirect (308 or 301). Which one you pick matters much less than every signal agreeing with it.

**What was wrong.** `dlway.org` redirected to `www.dlway.org` (you confirmed this with `curl`), while the site itself tells Google the opposite: its canonical tags, `sitemap.xml`, structured data and social cards are built from `NEXT_PUBLIC_APP_URL`, and fall back to `https://dlway.org`. So Google was told "the real page is `dlway.org/...`" by pages on `www`, and then sent from `dlway.org` to `www`. That produces exactly your two messages, "Page with redirect" and "Alternate page with proper canonical tag". Your AI Overview screenshot citing `www.dlway.org` while your search result shows `dlway.org` is the same split.

**Which address to pick: `dlway.org` (no `www`).** It is what the code defaults to, what your email addresses and brand use, and what Google already shows. `www` is also fine, and the whole guide works with it if you swap the names; the only reason to choose it is to avoid the checklist below.

**Steps, in this order.** Do them in one sitting so sign-in is never half-switched.

1. **Sign-in settings first.** The app builds its sign-in return addresses from `NEXT_PUBLIC_APP_URL`, so the places that list allowed addresses must know the new one before you switch:
   - **GitHub:** Settings, Developer settings, OAuth Apps, your app: set the Authorization callback URL to `https://dlway.org/api/auth/callback/github`. (GitHub accepts one per app, so change it at the moment you switch.)
   - **Firebase / Google sign-in:** Firebase console, Authentication, Settings, Authorized domains: add `dlway.org` (keep `www.dlway.org` listed).
   - Anything else that holds your address: Stripe (billing is switched off), email provider links, the LinkedIn and GitHub profile website fields.
2. **Environment variable.** Vercel, Project, Settings, Environment Variables: set `NEXT_PUBLIC_APP_URL` to `https://dlway.org` for **Production**. It is baked in at build time, so **redeploy** afterwards.
3. **Domains.** Vercel, Project, Settings, Domains:
   - `dlway.org`: set as the primary domain, with no redirect on it.
   - `www.dlway.org`: Edit, **Redirect to Another Domain**, `dlway.org`, **308 Permanent**.
4. **Check it** (Windows `cmd`; the first line of each answer is what matters):

   ```
   curl -sI https://dlway.org            (200 OK)
   curl -sI https://www.dlway.org        (308, Location: https://dlway.org/)
   curl -sI http://dlway.org             (308 to https)
   curl -s https://dlway.org/sitemap.xml (every <loc> starts https://dlway.org/)
   curl -s https://dlway.org             (search the output for: rel="canonical" href="https://dlway.org")
   ```
5. **Search Console:** open the Domain property, resubmit the sitemap, and request indexing for the home page. The old `www` addresses will show up under "Page with redirect" for a while, which is now correct and needs no action.

**What switching costs.** Visitors who are signed in at `www.dlway.org` will be signed out once, because the sign-in cookie belongs to that exact address. **Projects saved "in this browser" are stored per address**, so a project saved while using `www.dlway.org` is not visible at `dlway.org`. Anyone with work they care about (you included) should use the Studio's save-to-folder option first. While the site is this new, that is a small cost; it only grows with time, which is a reason to do it now.

**Do not** try to solve this with a redirect in the page code. The domain setting in Vercel is the one place that can be changed without a deploy, and it is faster than the application.

### What to do with `dlway.vercel.app`

That is Vercel's free address for the project. It serves the same site, so Google can find it and treat it as a copy (another likely source of "Alternate page with proper canonical tag"; the canonical tags point at your real address, which is the correct way for a copy to behave).

**Do not just delete it as a first move; make it redirect.** In Vercel, Domains, open `dlway.vercel.app`: if Edit offers **Redirect to Another Domain**, send it to `dlway.org` with a 308. That passes anything that already points at it to the real address. If Vercel only offers **Remove**, removing it is fine: the site lives on your own domain, and every deployment keeps its own preview address regardless.

Before you remove or redirect it, check that nothing you depend on uses it: an OAuth app's callback list, Firebase's authorized domains, a monitor, a link you have shared, or a Search Console property. Then check in Search Console (Domain property, Pages) whether any `dlway.vercel.app` URL appears. If none do, there is nothing more to do. If some show as "Alternate page with proper canonical tag", they will drop out by themselves within weeks after the redirect. Do not use the Removals tool for them.

If you would like the code to enforce it as well, a small addition can tell search engines not to index any request that arrives on a `*.vercel.app` host. It would never apply to your own domain.

### "Crawled, currently not indexed" (20 pages)

**What it means.** Googlebot fetched these pages, read them, and decided not to keep them, **for now**. Google does not say why, and it is not a penalty. It is the most common message on a new site, and it is the one to take seriously.

**Why it happens on a site like this one.** In rough order of likelihood:

1. **The domain is new and has no links.** Google has no evidence yet that people want these pages, so it indexes a small slice first. This is the biggest factor and the one that only time and links fix.
2. **Documentation pages that overlap.** There are 38 documentation pages and 26 tutorials, many on neighbouring topics (`/docs/prepflow` and `/docs/prepflow-transforms`, `/docs/dashboard`, `/docs/dashboard-charts`, `/docs/dashboard-calculations`). If two pages answer nearly the same question, Google keeps one.
3. **Pages that are short or mostly lists.** A page with a few lines under a heading is "thin".
4. **Pages nobody links to.** A page that is only in the sitemap, with few links from your own other pages, looks unimportant.
5. **Sign-in pages.** `/login` and `/signup` had nothing for a search to find, and were indexable. They are now set to `noindex`, so they will move to "Excluded by noindex tag", which is correct.
6. **Rendering trouble.** The home page ran a heavy WebGL scene that a crawler cannot draw well. Crawlers now skip it ([section 12](#12-speed-what-pagespeed-insights-does-and-does-not-mean)), so Google reads the plain page.

**What to do.** In this order:

1. Open the message and **write down which 20 URLs**. Sort them into: documentation, tutorials, public pages, other. If most are documentation or tutorials, the cause is probably 1 to 4.
2. **Do not mass-request indexing.** It does not help and uses up the daily limit.
3. For each URL you care about, **make it better than the page it overlaps**: a clear first paragraph that says what the page is and who it is for, a worked example, a screenshot, links to the next step. Merge two pages that answer the same question into one longer page and redirect the old URL to it.
4. **Link to them.** Every documentation and tutorial page should be linked from at least two other pages (the docs index, a related page, the home page's module sections, a blog post).
5. **Get a few real links** from outside ([section 9](#9-linkedin-and-github-how-to-use-them-for-search) and [section 10](#10-other-places-worth-being-listed)). Even a handful moves a new domain from "unknown" to "exists".
6. After a real improvement to a page, inspect it and request indexing once. Then wait two to four weeks. A page that stays "crawled, not indexed" after clear improvements and some links is a page to merge or remove.

Expect this number to fall over weeks, not days. Do not use Validate fix on this message until you have changed the pages.

---

## 6. The name: DLWAY, and what Google says about you

### The spelling

The logo draws the A as a pointed shape that looks like a Greek Λ. Search engines do not read Λ as A, so a page that wrote the name with one was about a different word, and Google's result for your name read "DLWΛY is …". The site now writes **DLWAY** everywhere it is text: titles, descriptions, headings, the documentation, the structured data, the sitemap, `llms.txt`, the README and the repository's other documents. A test (`__tests__/lib/seo.test.ts`) fails if a Λ comes back into any of those.

Keep to it outside the site too: LinkedIn, GitHub, Product Hunt, your email signature, posts, directories, everything people can copy from. One spelling, in capitals, `DLWAY`. If you describe the logo, say "the logo's A is drawn as a peak", not "DLWΛY". The drawn A lives in the logo image only.

Google reads text on a page and re-reads pages slowly, so for a few weeks results may still show the old spelling. Request indexing for the home page, `/about` and `/privacy` after deploying to speed that up.

### What the AI Overview said, and why

Your two screenshots:

- *"DLWΛY is a browser-based artificial intelligence (AI) and machine learning development environment"* with a note about the privacy policy being updated on 20 February 2026. Mostly right, and it quoted your site as the source (as `www.dlway.org`).
- *"DLWΛY (DLWAY, Inc.) is a remote-first software company. If you meant something else, you might be looking for: daily.dev, DriveItAway (DWAY)…"* Wrong, and it has two causes.

**Cause 1: the privacy page.** `app/privacy/page.tsx` ends with `Address: DLWAY, Inc., Remote-first Company`. It is the only place on the site that describes DLWAY as a company, and it is almost certainly where "remote-first" and "DLWAY, Inc." came from (the same answer quoted the privacy policy's date). Nothing else on the site says anything different to correct it. **Change that line** to what is true: the real legal name if there is one, the real place or "Remote", and make sure the first sentence of the page says what DLWAY *is* (a browser-based machine learning workspace), not what kind of organisation it is. If DLWAY is not a registered company called "DLWAY, Inc.", drop the "Inc.".

**Cause 2: Google is unsure what "DLWAY" is.** The name is new, it looks like "DWAY" and "daily.dev", and there is not yet enough elsewhere on the web that says "DLWAY is this product". The "If you meant something else" list is Google hedging. You fix that by repeating the same facts in more places, which is what the rest of this guide is for:

- The same one-line description everywhere: *"DLWAY (Deep Learning, Your Way) is a zero-install machine learning workspace that runs in your browser."* It is on the home page, the About page, the structured data and `brand/dlway-copy.md`. Use it as the first line of the LinkedIn page and the GitHub organisation too.
- Link the profiles to the site and the site to the profiles. The site's structured data lists them as `sameAs` as soon as you add them to `lib/site.ts`. That is the machine-readable way of saying "these pages are the same organisation".
- A few independent mentions: a launch post, a directory entry, an article by someone else.

You cannot edit an AI Overview and there is no markup that controls it. It is built from pages Google has indexed plus what it knows about the entity, so the fix is more consistent, better-indexed facts. It changes slowly, over weeks.

### Searching with the symbol

When you search for the Greek-letter spelling, dlway.org is the first result. That is what you want, and it will keep working: Google matches on meaning as well as on letters. Do not add Λ back anywhere to improve it.

### Your name in the result itself

Google shows a "site name" above the title (currently `dlway.org`). It takes it from the `WebSite` structured data on the home page, which now says `name: DLWAY` and `alternateName: dlway.org`, and matches it against the page title and `og:site_name` (also DLWAY). It will change to "DLWAY" when Google next reads the home page and decides to trust it. There is nothing to submit.

---

## 7. On-page SEO: what is in place and what to keep doing

What the site already does, from reading the code and from checking what the running site serves:

| Thing | State |
|---|---|
| One address per page | Every public page has a canonical pointing at itself (`pageMetadata` in `lib/seo.ts`). All 70 sitemap URLs return 200 and are indexable. |
| Titles | Home: "DLWAY: Deep Learning, Your Way \| ML Workspace in Your Browser" (61 characters; keep titles to about 60). Other pages: "<Page> \| DLWAY". |
| Descriptions | Each page has its own. The home page's is 158 characters (keep to about 155). |
| Headings | One `<h1>` per page. |
| Content in the HTML | Pages are rendered on the server, so the text is in the HTML Google first receives. |
| Structured data | `Organization`, `WebSite`, `WebApplication`, `FAQPage` on the home page; `BreadcrumbList`, `TechArticle`, `BlogPosting` on content pages. |
| Social cards | An Open Graph image for sharing (`app/opengraph-image.tsx`). |
| `robots.txt` | Allows everything, including named search and AI crawlers, and points at the sitemap. |
| `sitemap.xml` | Generated; lists only pages meant for search. |
| Pages kept out of search | Studio (behind sign-in), sign-in, sign-up and the password pages (`noindex`), and the pricing page, which is switched off (a 404). The blog index is indexable. |
| Language and mobile | `lang="en"`, a viewport, a colour scheme. |
| HTTPS | Forced, with HSTS. |

To keep it that way when you add pages:

- **Every new page goes through `pageMetadata`** (title, description, path). A page with no description gets a snippet chosen by Google, usually a poor one.
- **Titles say what the page is, then the brand.** "Train a classifier in your browser | DLWAY" beats "Tutorial 3".
- **Descriptions are one or two sentences that make someone want to click**, around 150 characters, with the page's main phrase in it.
- **One `<h1>` per page, with the main phrase in it.** Use `<h2>` and `<h3>` as real sections.
- **Link pages to each other with descriptive link text**: "see the [PrepFlow transforms reference](…)" rather than "click here".
- **Every image gets `alt` text** that says what it shows. Screenshots of the product are the best images you have.
- **Keep URLs short, lowercase and permanent.** If you rename one, redirect the old one (a permanent redirect), or links and rankings are lost.
- **Test structured data** with Google's Rich Results Test and the Schema Markup Validator (`validator.schema.org`) after changing it.
- **Nothing important only in JavaScript.** If a page's text only exists after a script runs, it may be crawled and not indexed.

### Things that look like SEO and are not worth your time

- **Keywords meta tag.** Google ignores it. (The site has one; it is harmless.)
- **`llms.txt`.** The site serves one for AI tools that read it. No major search engine is documented as using it for ranking. It costs nothing; do not spend time on it.
- **Submitting to hundreds of directories.** Low-quality links do nothing. A handful of good ones ([section 10](#10-other-places-worth-being-listed)) are enough.
- **Buying links, link exchanges, "SEO packages".** They break Google's rules and can lead to your pages being dropped.
- **Stuffing the same phrase into a page.** It reads badly and is ignored.

---

## 8. Content: what to write

Search engines rank pages that answer questions. A product with 38 documentation pages and 26 tutorials already has a lot. What is missing is pages written for people **who do not know DLWAY exists yet** and are searching for the problem it solves.

**The blog is empty.** The blog page is indexable and in the sitemap, but an index with nothing on it gives Google little to keep. The highest-value single step in this section is publishing the first post (posts live in `lib/content/blog.ts`).

Starting points, each aimed at something a person types into Google:

- *Train a neural network in your browser: a walkthrough with TensorFlow.js and WebGPU.*
- *How to prepare a CSV for machine learning without installing Python.*
- *A browser-based alternative to Jupyter and Colab: what runs locally and what does not.*
- *Keeping your data private while you train a model: what stays on your machine.*
- *Visual neural network builder: from a diagram to working code.*
- *DuckDB in the browser: querying a large file without a server.*
- *From a research paper to a baseline model: a worked example.* (You already have the tutorial; a post that tells the story and links to it earns a second page.)
- *What we learned building an ML workspace in the browser.* Engineering write-ups are what people share and link to, and what Hacker News reads.

How to write each so it ranks and is worth linking to:

1. **Answer the question in the first paragraph.** Then show how.
2. **Show the product doing it**: real screenshots, a short screen recording, working code. Anyone can write generalities.
3. **Link to the matching documentation and tutorial pages**, and make sure they link back.
4. **Say who it is for and what they need** (browser, data size) honestly.
5. **Update old posts** when the product changes, and keep the same URL.

On "Crawled, currently not indexed": the pages Google is most likely to keep are the ones that are clearly different from every other page on the site and from what other sites already say. Original examples and honest comparisons do that; rewording the same documentation does not.

---

## 9. LinkedIn and GitHub: how to use them for search

### What they do, and what they do not

Be straight with yourself about this, because most advice on it is wrong.

- **They do not give you a big ranking boost.** Links from LinkedIn and GitHub are generally marked `nofollow`, which tells Google not to pass ranking strength through them.
- **They do four useful things:**
  1. **They tell Google who you are.** A LinkedIn company page and a GitHub organisation, both named DLWAY, both linking to dlway.org, and listed on the site as `sameAs`, are strong evidence that "DLWAY" is a real organisation with that website. This is what fixes the "DLWAY, Inc. is a remote-first software company" kind of confusion.
  2. **They rank for your name themselves.** When someone searches "DLWAY", a LinkedIn page and a GitHub page in the results next to your site take space that a rival, or a wrong guess, would otherwise take.
  3. **They make you discoverable.** Google crawls both constantly, and a link there is often how a new site is found.
  4. **They bring people**, who may link to you, and who are what the site is for.

### Step 1: connect them to the site

Paste the two addresses into `lib/site.ts`:

```ts
export const SOCIAL_PROFILES: SocialProfile[] = [
  { label: "X", href: "https://x.com/dlwayorg" },
  { label: "LinkedIn", href: "https://www.linkedin.com/company/145281867/" },
  // { label: "Instagram", href: "https://www.instagram.com/<handle>/" },
  // { label: "YouTube", href: "https://www.youtube.com/@<handle>" },
];
```

(This is what is there now. Use a profile's public address, never its admin view. A new site's host also goes under `references` in `lib/privacy/networkInventory.json`, or the build stops.) That makes the footer show the two icons, the contact page show its "Follow Us" card, and the home page's structured data list both as `sameAs`. Deploy, then check the result with Google's Rich Results Test or `https://validator.schema.org` on `https://dlway.org`: the `Organization` should list both.

### Step 2: the LinkedIn company page

- **Name:** exactly `DLWAY`. **Page address (vanity URL):** `linkedin.com/company/dlway`, if it is free. Choose it once; changing it later breaks links.
- **Website field:** `https://dlway.org`, with no `www`, no trailing path, and the same address everywhere.
- **Tagline (120 characters):** the one in `brand/dlway-copy.md`: *"Data to deployed model, in one browser tab. A local-first ML and data workspace."*
- **About:** start with the one-liner: *"DLWAY (Deep Learning, Your Way) is a zero-install machine learning workspace that runs in your browser."* The first lines are what appears in search, so say what it *is* first, before any story. `brand/dlway-copy.md` has a full About text and a specialties list ready to paste.
- **Logo and banner:** use the square mark for the logo and the wordmark on the banner. Same images as the site and GitHub.
- **Industry and size:** Software Development, 2–10 employees. Be accurate.
- **Spelling:** `DLWAY` in the name, tagline and description. No Λ.
- **Have the founders list DLWAY as their current job** ("Experience" on their own profiles). Their profiles link to the company page, and the page shows who is behind it. Ask them to share your posts.
- **Post regularly, with links to specific pages.** A new tutorial, a feature, a blog post. Link to the page itself (`https://dlway.org/docs/prepflow`), not the home page each time. One or two posts a week is enough; one useful post beats five thin ones.
- **Use LinkedIn Articles or a newsletter** for longer pieces. Publish the full text on your own blog first and link to it, so your site, not LinkedIn, is the original.
- Ask people who like the product to follow the page and to mention it in their own words. Real engagement helps the page itself show up for "DLWAY".

### Step 3: the GitHub organisation

The repository you are working in lives at `github.com/Overproness/DLWAY`, which is under a personal or other account. For the company profile:

- **Create or use an organisation named `dlway`** and put the company's public things there.
- **Fill in the organisation profile**: name `DLWAY`, description (the one-liner), **URL: `https://dlway.org`**, email `info@dlway.org`, the logo, location if you want one.
- **Add a profile README**: create a repository called `.github` in the organisation, with `profile/README.md`. It is shown on the organisation's front page. Put: the one-liner, a link to the site, the documentation and the tutorials, and a short list of what the product does.
- **Pin your best repositories** (up to six).
- **For every public repository**, fill in the **About** box on the right: a description, the website `https://dlway.org`, and **topics**. Good topics for this project: `machine-learning`, `deep-learning`, `tensorflowjs`, `webgpu`, `pyodide`, `duckdb-wasm`, `no-code`, `data-preparation`, `visual-programming`, `browser-based`. GitHub's topic pages are crawled and ranked.
- **Write the README as a landing page**: a heading `DLWAY`, a logo, the one-liner, a screenshot or short video, "try it at dlway.org" as a normal link, and links to the docs and tutorials. It is the page most likely to be found for "dlway github".
- **Decide what to make public.** Search needs something to find. You do not have to open-source the product. Useful public repositories that cost you little: example datasets and notebooks, exported model projects, a Studio-export template, a `dlway-examples` repository with the tutorial projects, or a public issue tracker and changelog. Each one links back to the matching tutorial.
- **Releases and a `CHANGELOG`** give you something to point at and something people link to.
- If the product repository stays private, nothing in it is visible to Google. The `README.md` in this repository is written for the project, not for search; make a separate short public README for the organisation.

### Step 4: keep it consistent

The same name (`DLWAY`), the same one-line description, the same logo, the same website address (`https://dlway.org`) on the site, LinkedIn, GitHub and every directory below. Differences ("DLWAY.org", "Dlway", "DLWΛY", `www`) are what make Google unsure they are one thing.

---

## 10. Other places worth being listed

In rough order of value for a developer tool. All of them are free. Do a few well rather than all of them badly.

1. **Hacker News, "Show HN".** A post titled "Show HN: DLWAY, a machine learning workspace that runs in your browser", linking to the site or an engineering write-up. Be there to answer comments for the first few hours. It brings the readers who write about tools and link to them.
2. **Product Hunt launch.** A dedicated page for DLWAY with a link to `https://dlway.org`. The listing is a lasting, indexed page about your product.
3. **Reddit**, where the rules of the community allow it: r/MachineLearning (use the "Project" tag), r/learnmachinelearning, r/datascience, r/webdev. Read each community's self-promotion rules first. A post that teaches something with the product as the example is welcome; "check out my tool" is removed.
4. **dev.to, Hashnode and Medium**: republish your posts there with the **canonical URL set to your own site's version**, so your site is the original and the copies point at it.
5. **Hugging Face** (an organisation page, and a Space that demonstrates the product) and **Kaggle** (a profile and a notebook that links to a tutorial). Both are visited by exactly the people DLWAY is for, and both have profile links.
6. **YouTube**: a three-minute demo, with `https://dlway.org` in the first line of the description.
7. **"Awesome" lists on GitHub** for TensorFlow.js, WebGPU, no-code ML, browser ML: open a pull request that adds DLWAY with a one-line description. Read the list's contribution rules.
8. **AlternativeTo, Crunchbase**: free profiles that say what DLWAY is and link to it.
9. **Stack Overflow and similar**: when a question is solved by something in your documentation, answer it and link, once, honestly. Not as a campaign.
10. **Student and university channels**: both founders are students. Course pages, lab or department newsletters and student ML societies link to tools like this, often from `.edu` sites.

**Do not**: buy links, use "link building" services, post the same text in many places, or have friends write fake reviews. They are worth less than nothing, and the penalty for them is real.

**Wikipedia and Wikidata**: not yet. They need independent coverage in news or books, and a page created without it is deleted. Revisit when there is press.

---

## 11. Bing, DuckDuckGo and AI assistants

- **Bing Webmaster Tools** (`bing.com/webmasters`): sign in, choose **Import from Google Search Console**, and it copies your verified property and your sitemap in one step. Bing's index also feeds DuckDuckGo, Ecosia and Yahoo, and some AI assistants' web search has drawn on it, so it is worth the five minutes.
- **IndexNow**: a way to tell Bing (and Yandex) the moment a page changes. Google does not use it. It needs a key file on the site; do it later if Bing is slow to find new pages.
- **AI assistants**: `robots.txt` allows the search and AI crawlers (`GPTBot`, `OAI-SearchBot`, `ClaudeBot`, `PerplexityBot`, and others) by name. Whether an assistant mentions DLWAY depends on the same things as Google's AI Overview: clear, consistent facts on indexed pages, and mentions elsewhere. To check, ask a few assistants "what is DLWAY?" once a month, and note what they get wrong. A wrong answer is a prompt to fix the page or profile it came from.
- **Crawlers see a plain page.** The home page's 3D scene is skipped for the crawlers in `lib/crawlers.ts` (search engines, AI crawlers, link-preview fetchers, SEO tools, and Google's Lighthouse), so they read the content directly. Real visitors whose browser has no graphics card to draw it with (graphics acceleration turned off, or no usable GPU) get the same plain page, decided in the browser by `lib/hardwareWebGL.ts` once the page has loaded. That check is separate from the crawler list, so a headless browser with no GPU (the kind a crawler that renders pages may run) gets the plain page too.

---

## 12. Speed: what PageSpeed Insights does and does not mean

PageSpeed Insights shows two different things at the top, and they are easy to mix up.

- **Field data ("Discover what your real users are experiencing")**: measured from real Chrome visitors. This is what Google's page-experience signals use, and what the Core Web Vitals report in Search Console shows. A new site has none until it has enough visitors.
- **Lab data ("Diagnose performance issues")**: a Lighthouse run on a simulated slow phone with no graphics card, one time, from a data centre. It is useful for finding problems. It is **not** what Google ranks on.

The landing page's 3D scene made the lab run look bad because the test machine has to draw it on a CPU. In line with what you asked, **the performance work itself has not been started**. What has changed: the scene is skipped when the visitor is a crawler, and that includes Google's Lighthouse runs (its user agent contains `Chrome-Lighthouse`). So the lab score for the page will now look much better than what a real visitor on a weak device gets. Treat it as the lab score of the page without the scene, not as a measure of the experience. When you do the performance work, the measure that matters is the field data in Search Console, once it appears.

If you prefer lab scores to show what a real visitor sees, remove `"chrome-lighthouse"` from the list in `lib/crawlers.ts`.

---

## 13. A routine to follow

**Weekly (15 minutes)**

- Search Console, Performance: the last 28 days, compared with the 28 before. Anything new in Queries?
- Indexing, Pages: did "Indexed" go up? Open any new reason.
- Check your email for a Search Console message.
- Publish or update one page. Share it on LinkedIn.

**Monthly (45 minutes)**

- Search for `dlway`, `dlway.org` and `DLWAY machine learning workspace` in a private window. Is dlway.org first? What does the description say? Does the AI Overview describe the product correctly? Note the date and what changed.
- Search Console, Links: new linking sites. Thank anyone who wrote about you.
- Look at Pages with the most impressions and the lowest CTR. Rewrite their titles and descriptions.
- Read your own documentation pages in the sitemap. Merge or improve any that overlap.
- Ask two or three AI assistants "what is DLWAY?".
- Update anything out of date on LinkedIn and GitHub so they match the site.

**After every release**

- Inspect any page you changed in URL Inspection. Request indexing for pages with real changes only.

**Rough expectations**

| When | What to expect |
|---|---|
| Weeks 1 to 4 | The home page and a handful of others indexed. A few impressions a day, mostly for your name. |
| Months 1 to 3 | Most documentation indexed. Your name returns your site first, with the right description, and the profile pages beside it. First impressions for general searches. |
| Months 3 to 6 | Clicks for specific searches (a particular tutorial's topic). Link building and posts start to show. |
| After 6 months | General searches such as "train a neural network in the browser" begin to be realistic, if the content is better than what is there and other sites link to it. |

---

## 14. What changed in the code, and what is still yours to do

### Changed in this update

- **Crawlers get the page without the 3D scene** (`lib/crawlers.ts`, `app/page.tsx`, `components/marketing/landing/ForwardPassLanding.tsx`). The server reads the user agent. For a crawler the landing page is the plain stacked layout (the same one reduced motion gets); the scene module's code is not executed, three.js is not downloaded, no WebGL context is created and the scroll driver and frame loop do not run. The text is identical. Visitors on real browsers are unaffected. A test lists real user agents of crawlers and of browsers, including one phone brand with "bot" in its name that must not be taken for a crawler.
- **The name is DLWAY everywhere** (`lib/site.ts` now has one name; structured data, keywords, documentation, FAQ, landing page, README and the repository's documents were updated; the theme preference key moved to `dlway-theme`, and an existing visitor's saved theme is carried over from the old key).
- **New logo** (`public/brand/dlway-logo-black.svg` and `dlway-logo-white.svg`, `components/brand/Logo.tsx`): the black one on a light page, the white one on a dark page, following the theme switch. Used in the navbar, the footer and the sign-in pages.
- **Plain DLWAY text in the "Introducing DLWAY" badge and the Studio header**, instead of a drawn Λ.
- **`/login` and `/signup` are `noindex`.**
- **`/blog` is no longer `noindex`** (`app/blog/page.tsx`, `app/sitemap.ts`). It was kept out of search while it had no posts, which Search Console reported as "Excluded by 'noindex' tag". It is now indexable and listed in the sitemap whether or not it has posts. The other `noindex` pages (`/login`, `/signup`, `/forgot-password`, `/reset-password`, `/studio`) are meant to be, and will keep showing under that message. A test fails if a page in `PUBLIC_PAGES` is `noindex` or missing from the sitemap.
- **Profile links** (`SOCIAL_PROFILES` in `lib/site.ts`) now list X and LinkedIn. The footer, the contact page and the structured data's `sameAs` read from it. The contact page's "Follow Us" card used to link to twitter.com and github.com's front pages, which said nothing about DLWAY; it now appears only when there are real profiles.
- **Organisation data**: the `Organization` now has a `slogan`, and the `WebSite` has `alternateName: dlway.org`.

### Yours to do

- [ ] Make `dlway.org` the primary address, redirect `www.dlway.org` and `dlway.vercel.app` to it, and set `NEXT_PUBLIC_APP_URL=https://dlway.org` ([section 5](#one-address-for-the-whole-site)).
- [ ] Search Console: add the Domain property, submit the sitemap, read the example URLs under each Pages message.
- [x] Add the X and LinkedIn addresses to `SOCIAL_PROFILES` in `lib/site.ts` (Instagram, YouTube and GitHub when they exist).
- [ ] Rewrite the privacy page's contact block (`app/privacy/page.tsx`).
- [ ] Set up the LinkedIn page and the GitHub organisation as in [section 9](#9-linkedin-and-github-how-to-use-them-for-search).
- [ ] Publish the first blog post.
- [ ] Add your site to Bing Webmaster Tools by importing from Search Console.
- [ ] After deploying, request indexing for `/`, `/about` and `/privacy`.
- [ ] Look at the two other things that live outside the code: the favicon should read well at 48 pixels (Google shows it beside your result), and there should be a good square logo on LinkedIn and GitHub.
