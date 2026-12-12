import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { PrivacyToc } from "@/components/marketing/PrivacyToc";
import { CONTACT_EMAIL, SUPPORT_EMAIL } from "@/lib/site";
import { HOST_ENTRIES, ROUTE_ENTRIES, VIA_LABELS, WHEN_LABELS } from "@/lib/privacy/networkInventory";

// Every statement here is meant to be checkable against the code. The table of online features is drawn from
// lib/privacy/networkInventory.json, which the build refuses to go without whenever the code names a new host or adds a server route
// (scripts/check-network-hosts.mjs). What usage analytics may record is lib/analytics/events.ts. What the account record holds is
// lib/models.ts. Deleting an account is lib/account/deleteAccount.ts.

const LAST_UPDATED = "December 12, 2026";

const summary = [
  "Your projects, datasets, files, code, notebooks, models and training results are processed and stored on your device: in your browser's storage or a folder you choose. DLWAY's server has no feature that stores them.",
  "You need an account to open the Studio. The server keeps that account (name, email, sign-in details) and a few settings you save there, listed below.",
  "Some features go online when you use them, such as AI providers, Kaggle, Hugging Face or a database. Each one is listed below with what it sends and where.",
  "Usage analytics is ours, stored in our own database, never contains your content, and is off when you switch it off or your browser sends Do Not Track or Global Privacy Control.",
  "We do not sell your data, do not show ads, and do not use your data to train AI models.",
];

type Section = { id: string; title: string; content?: string; table?: "online" | "server" };

const sections: Section[] = [
  {
    id: "who-we-are",
    title: "Who We Are",
    content: `DLWAY is an independent project based in Pakistan. It is responsible for the information described in this policy.

**Contact:** ${CONTACT_EMAIL}. For privacy questions, write to the DLWAY Privacy Team at the same address.`,
  },
  {
    id: "desktop-app",
    title: "Downloading and Installing DLWAY Desktop",
    content: `**Downloads:** When you download the desktop app from our website, we add one to a daily count of that platform and version, with the country our host reports and whether you were signed in, and, if you arrived from another site with analytics on, which kind of site and which site it was (for example "social network: reddit"). No name, address or account is kept with it, and browsers sending Do Not Track or Global Privacy Control are not counted. The file itself comes from GitHub, which keeps its own logs.

**Short links:** Links we post on social media (dlway.org/go/...) add one to a daily count of the link's source, campaign and post, then send you on to the page. Nothing about you is kept with that count, and Do Not Track and Global Privacy Control are respected here too.

**Install count:** The app's first-run setup offers to share an anonymous install count, and you can switch it off there or later under Help → Check for Updates. When it is on, the app sends once per version: the version, your system, processor type, package type and Linux distribution name, and a random id it made on your computer (we store only a keyed hash of it). Nothing about your files, projects or account is sent. These counts are kept for up to 13 months.`,
  },
  {
    id: "on-your-device",
    title: "What Stays on Your Device",
    content: `DLWAY is built so that your work runs in your browser.

**Your work:** Projects, datasets, files, code, notebooks, dashboards, models, training runs and their results are kept in your browser's storage (IndexedDB and similar) or in a project folder on your computer that you choose. Training, data preparation, Python (through Pyodide) and JavaScript run in your browser. DLWAY's server has no feature that receives your project files for storage.

**Keys you enter in the browser:** AI provider keys you choose to remember, your GitHub token and cloud-bucket keys are kept in your browser's local storage. A cloud bucket's key is used in your browser to sign each request and is sent only to that storage provider. An AI provider key is sent with each AI request through our server to that provider, and is not stored on our server.

**Preferences:** Your theme, layout and similar settings are kept in your browser's local storage, not in cookies and not on our server.

**Opening without a connection (off unless you switch it on):** If you switch on Settings → Compute → Open the Studio without a connection, your browser keeps a copy of the Studio's own files (its pages, scripts and libraries, never your data) so that, once it has been opened with a connection, it opens without one. So that it can open as you, the account's id, name and email are then kept in local storage for a week after your session was last confirmed; signing out or switching it off removes them. While offline, nothing that needs our server works until you reconnect.

**What you remove:** Clearing this site's data in your browser removes all of the above from that browser. Export anything you want to keep first.`,
  },
  {
    id: "account",
    title: "Your Account",
    content: `An account is required to open the Studio. Our server keeps this account record:

**Identity:** Your name and email address, when the account was created, and whether you sign in with email and password, Google or GitHub (with the Google or GitHub account's identifier, and the GitHub user name or Google email of any account you link).

**Sign-in security:** A one-way hash of your password (never the password itself), whether two-factor sign-in is on, its method, and the secret your authenticator app uses. Sign-in sessions are kept as hashed tokens that expire after 7 days. Password-reset links expire after one hour.

**Plan fields:** Your plan, fields for usage counts and recent activity (which the server does not currently fill in), and, if you ever paid through Stripe, the Stripe customer and subscription identifiers. Payments are switched off while DLWAY is free.

**Settings you save on our server:** Database connections you add (their settings, with passwords and keys encrypted), a cached outline of each database's tables, and a log of writes made through them (which table, how many rows, a fingerprint, and whether it worked; not the rows themselves). Kaggle and Hugging Face keys you save, encrypted. AI restrictions and limits you set, daily counts of AI requests and tokens (these expire on their own), and approvals you gave the Copilot agent (a fingerprint of the plan, the project's identifier, what it may do, and when the approval expires).

**Organisations:** If an organisation adds you, your membership and role. Changes you make to an organisation's AI policy are recorded for that organisation.

Your account record is kept until you delete your account.`,
  },
  {
    id: "online-features",
    title: "Online Features",
    content: `Everything below is something a feature does when you use it or switch it on. Nothing on this list happens just because a page is open. The list is generated from the same inventory the build checks the code against, so a new destination cannot be added to DLWAY without appearing here.

**Google Drive, OneDrive and Dropbox:** If you import from them, your browser signs in to Google, Microsoft or Dropbox and reads the files you choose straight into your browser; no file and no sign-in token passes through DLWAY's server. On Google, DLWAY asks only for the files you pick (the drive.file permission); on Microsoft, to read your files (and, only when you open one someone shared with you, to read shared files); on Dropbox, to read the names and contents of your files and folders and your account's name and email (to label the sign-in). It cannot change or delete anything in any of them. Dropbox's sign-in is renewed in your browser with a token that is kept only there and forgotten after 30 days without use. DLWAY's use of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements. Signing out of DLWAY forgets these sign-ins in this browser; you can also remove DLWAY's access in your Google, Microsoft or Dropbox account.`,
    table: "online",
  },
  {
    id: "our-server",
    title: "What Passes Through Our Server",
    content: `Some features go through DLWAY's server, because a browser cannot reach that service directly or because a key must be kept off your device. Our server forwards what the feature needs and keeps only what the right-hand column says.`,
    table: "server",
  },
  {
    id: "analytics",
    title: "Usage Analytics",
    content: `To find out where people get stuck, DLWAY records a short list of usage events. The browser sends them to our own server, which keeps only the events and details on a fixed list, scrubs any text again, and stores counts in our own database. Nothing is sent to an analytics company.

**What is recorded:** Which page or Studio module you opened and how long you actively used it; which site sent you here (its name and any campaign tag in the link, never the full address); the country you are in, and the kind of device, browser and operating system (their names only); which buttons and links you click (their kind and short label, and never a label from inside your data, files or code); errors you run into; when you send a bug report; and that you did something worth counting, such as making a project, adding a dataset, training a model, running a pipeline or sending a Copilot message (only that it happened, never what was in it); and, for AI features, which provider and model answered, how many tokens the provider counted, how long it took and whether it worked, and the names of the tools an AI agent ran, with their time and outcome (never a prompt, an answer, or a tool's input or result).

**What is never recorded:** Your files, datasets, file names, code, prompts, AI answers, keys, or anything you type into a field. File names, web addresses, email addresses, long numbers and quoted text are removed from error messages before they leave your browser, and again on our server.

**How it is identified:** Usage events are tied to a random identifier kept in your browser, which our server stores only as a keyed hash. They are not tied to your name, email or account. Separately, when you sign in or open the Studio our server notes that your account was used that day, and when you sign up it notes the day, how you signed up and, if you came from another site, which one. These are kept under a code made from your account with a secret key only our server holds: the code does not show whose it is, though our server could work it out for a given account. They are never joined to the usage events.

**Your IP address:** It is used to work out your country (our host does this for each request) and, in the server's memory only, to limit how many requests one address can send. It is not stored with analytics.

**How long:** Clicks and errors are deleted after 90 days, visits after 13 months, counts of what people got done after about 13 months, and the daily account counts after about two years. The record of when you signed up and where you came from is deleted when you delete your account.

**Turning it off:** Settings → Privacy has a switch. When it is off, no usage events are sent from that browser. A browser that sends Do Not Track or Global Privacy Control is treated as switched off unless you switch it on yourself, and is also left out of the daily account count. Usage analytics is also off for any installation or organisation set to an industry or offline AI policy, and for the accounts our own team uses for testing.`,
  },
  {
    id: "email-and-logs",
    title: "Email and Server Logs",
    content: `**Email we send:** Only messages you ask for or need for your account: two-factor sign-in codes and password-reset links. We do not send marketing email.

**Messages you send us:** The contact form, bug reports and waitlist sign-ups are emailed to our inbox and are not stored in our database. A bug report can include technical details, which the form lets you leave out: the page you were on, your browser's user-agent text, screen size, language, app version and theme.

**Server logs:** Our server writes operational logs: which route was called, how long it took, error messages, account identifiers, and the recipient address and subject line of each email we send (for a message, bug report or waitlist sign-up you send us, the subject line can include the subject or summary you wrote and your name or email address). The content of your requests (your files, queries, prompts or the body of a message) is not written to the logs. The logs are kept by our hosting provider for a limited period.`,
  },
  {
    id: "cookies",
    title: "Cookies",
    content: `DLWAY uses no advertising or tracking cookies. These are all the cookies it sets:

**dlway_refresh:** Keeps you signed in. Lasts 7 days, renewed as you use DLWAY.

**dlway_access:** Set for 15 minutes after you sign in with GitHub, to finish signing in.

**dlway_gh_oauth_state:** Set for a few minutes while you sign in with GitHub, to check the sign-in really started here.

**studio_ai_network:** Set only when an industry or offline AI policy applies to you, so the server can enforce it. Lasts one day.

**dlway_src:** When you arrive from another site with analytics on, holds that site's name (and any campaign tags) for one hour, so that a sign-up or a download in that hour can be credited to it.

Signing in with Google uses Google's own sign-in window, which may set Google's cookies under Google's policy.`,
  },
  {
    id: "sharing",
    title: "Sharing and Service Providers",
    content: `We do not sell, rent or trade your personal information, and we do not use your data to train AI models.

**Service providers:** We use a hosting provider (Vercel) to run the site and server, a database provider to store the account records and analytics counts described above, an email provider to send sign-in codes and reset links and to deliver messages you send us, Google (Firebase) for signing in with Google, GitHub for signing in with GitHub, and Stripe for payments when they are switched on. They process information only to provide those services. Their servers may be outside Pakistan.

**Services you connect:** When you use an online feature (an AI provider, Kaggle, Hugging Face, a database, a cloud bucket, GitHub), what that feature sends goes to that service under your own agreement with it. The table above lists what each one receives.

**Legal requirements:** We may disclose information if the law requires it. If we receive such a request about your account, we will tell you unless the law forbids it.

**If DLWAY changes hands:** If the project is transferred, this policy continues to apply to information collected under it, and we will tell you before any change.`,
  },
  {
    id: "security",
    title: "Security",
    content: `**In transit:** Everything between your browser and our server is encrypted with TLS.

**At rest:** Passwords are stored as one-way hashes. Saved database passwords and Kaggle and Hugging Face keys are encrypted on our server.

**Access:** Only the people who run DLWAY can reach the server's data, and only to operate the service.

**Code that runs in your browser:** The Studio runs your code in isolated workers, and pages from other sites cannot frame it. The libraries it needs are served from DLWAY's own site, each pinned by a hash of its contents. A few features fetch code from elsewhere when you use them: Python packages (each checked against a hash in the Python lock file DLWAY serves), packages you add to a code step, and in-browser AI models. The table above lists them.

**Incidents:** If a security incident affects your information, we will tell you as the law requires. To report a vulnerability, write to ${SUPPORT_EMAIL}.

No method of transmission or storage is completely secure, and we cannot guarantee absolute security.`,
  },
  {
    id: "your-rights",
    title: "Your Rights",
    content: `You can ask to see, correct, export or delete the information we hold about you, object to how we use it, or withdraw consent you gave.

**Delete your account:** Settings → Profile → Delete account removes your account record and everything our server keeps under it: sessions, saved database connections and their write log, saved Kaggle and Hugging Face keys, AI settings, usage counts and approvals, organisation membership, the analytics records kept under your account's code, and, for Google sign-in, DLWAY's record of it at Google. You confirm with your email address and, if your account has one, your password. If you cannot sign in, write to ${CONTACT_EMAIL} from the account's email address and we will do it for you. Projects in your browser or folders are not on our server; clearing your browser's storage for this site removes them from that browser.

**Anything else:** Write to ${CONTACT_EMAIL}. We answer within 30 days.`,
  },
  {
    id: "commitments",
    title: "Our Commitments",
    content: `**Your work stays yours:** Your datasets, files, code, notebooks, models and training results are processed and stored on your device. DLWAY's server has no feature that stores them.

**Analytics stays small:** Usage analytics is limited to the published list of events, never contains your content, is stored by us and not by an analytics company, and is off when you switch it off or your browser asks not to be tracked.

**No hidden trackers:** There is no advertising or session-recording code in DLWAY.

**Every online feature is listed:** Each place DLWAY's code can send data is listed above with what it sends, where, and what is kept. The build checks the code against that list.

**New kinds of data:** If DLWAY starts sending a new kind of data anywhere, it is added to this policy first. A change that sends more from a feature you already use takes effect 30 days after we publish it, and is off until you switch it on.`,
  },
  {
    id: "check-yourself",
    title: "How to Check This Yourself",
    content: `**Your browser's developer tools:** Open them (F12), choose the Network tab, and use the Studio. Every request your browser makes is listed, with where it went and what it carried.

**Cut the connection:** Switch on Settings → Compute → Open the Studio without a connection, open the Studio once with a connection, then disconnect (or tick Offline in the developer tools' Network tab) and reload. The Studio opens, and your projects, data and model training keep working on your computer. (Python also works without a connection once you have chosen Keep for offline use in a code step.)

**Settings → Privacy → Connections this session:** Lists the sites this page contacted while you used it, matched to the features above. A page could misreport its own activity, so the developer tools are the stronger check; this list is a convenience.`,
  },
  {
    id: "changes",
    title: "Changes to This Policy",
    content: `When this policy changes we update the date at the top. Every earlier version is kept, and we will send you a copy on request. For a significant change we will also tell you by email or in the Studio before it takes effect, and a change that sends more data from a feature you already use takes effect only after 30 days.`,
  },
];

function Paragraphs({ content }: { content: string }) {
  return (
    <div className="space-y-3">
      {content.split("\n\n").map((para, j) => {
        if (para.startsWith("**") && para.includes(":**")) {
          const [head, ...rest] = para.split(":**");
          return (
            <div key={j}>
              <span className="text-sm font-semibold">{head.replace("**", "")}:</span>
              <span className="text-sm text-muted-foreground"> {rest.join(":**")}</span>
            </div>
          );
        }
        return (
          <p key={j} className="text-sm leading-relaxed text-muted-foreground">
            {para}
          </p>
        );
      })}
    </div>
  );
}

function OnlineFeatures() {
  return (
    <div className="mt-5 space-y-3">
      {HOST_ENTRIES.map((entry) => (
        <div key={entry.feature} className="rounded-lg border border-border p-4">
          <div className="text-sm font-semibold">{entry.feature}</div>
          <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">{entry.hosts.join(", ")}</div>
          <dl className="mt-3 grid gap-x-4 gap-y-1.5 text-xs sm:grid-cols-[8rem_1fr]">
            <dt className="text-muted-foreground">What is sent</dt>
            <dd>{entry.sends}</dd>
            <dt className="text-muted-foreground">How</dt>
            <dd>{VIA_LABELS[entry.via]}</dd>
            <dt className="text-muted-foreground">When</dt>
            <dd>{WHEN_LABELS[entry.when]}</dd>
            <dt className="text-muted-foreground">What is kept</dt>
            <dd>{entry.stored}</dd>
          </dl>
        </div>
      ))}
    </div>
  );
}

function ServerRoutes() {
  return (
    <div className="mt-5 overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-left text-xs">
        <thead className="bg-muted/40 text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">Feature</th>
            <th className="px-3 py-2 font-medium">What passes through</th>
            <th className="px-3 py-2 font-medium">What our server keeps</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {ROUTE_ENTRIES.filter((r) => !r.route.startsWith("/api/admin")).map((route) => (
            <tr key={route.route} className="align-top">
              <td className="px-3 py-2 font-medium">{route.feature}</td>
              <td className="px-3 py-2 text-muted-foreground">{route.sends}</td>
              <td className="px-3 py-2 text-muted-foreground">{route.stored}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Privacy() {
  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navbar />
      <div className="flex flex-1 pt-16">
        {/* TOC Sidebar */}
        <aside className="w-64 shrink-0 border-r border-border sticky top-16 h-[calc(100vh-4rem)] overflow-y-auto hidden lg:block">
          <div className="p-5">
            <p className="text-xs font-semibold uppercase text-muted-foreground tracking-wider mb-4">Contents</p>
            <PrivacyToc sections={sections.map(({ id, title }) => ({ id, title }))} />
          </div>
        </aside>

        {/* Content */}
        <main className="flex-1 overflow-y-auto">
          <div className="max-w-2xl mx-auto px-8 py-12">
            <div className="mb-10">
              <h1 className="text-3xl font-bold mb-2">Privacy Policy</h1>
              <p className="text-xs text-muted-foreground">Last updated: {LAST_UPDATED}</p>
            </div>
            <div className="mb-12 rounded-lg border border-border bg-muted/30 p-5">
              <p className="mb-3 text-sm font-semibold">In short</p>
              <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
                {summary.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>

            <div className="space-y-12">
              {sections.map((section, i) => (
                <section key={section.id} id={section.id}>
                  <div className="flex items-center gap-3 mb-4">
                    <span className="text-xs font-mono text-muted-foreground">{String(i + 1).padStart(2, "0")}</span>
                    <h2 className="text-lg font-bold">{section.title}</h2>
                  </div>
                  {section.content && <Paragraphs content={section.content} />}
                  {section.table === "online" && <OnlineFeatures />}
                  {section.table === "server" && <ServerRoutes />}
                  {i < sections.length - 1 && <div className="mt-12 border-b border-border" />}
                </section>
              ))}
            </div>
          </div>
        </main>
      </div>
      <Footer />
    </div>
  );
}
