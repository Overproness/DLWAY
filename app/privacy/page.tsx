import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { PrivacyToc } from "@/components/marketing/PrivacyToc";

const sections = [
  {
    id: "information-we-collect",
    title: "Information We Collect",
    content: `We collect information you provide directly to us, such as when you create an account, use our services, or contact us for support.

**Account Information:** When you create an account, we collect your name, email address, and password.

**Usage Data:** To find out where people get stuck, DLWAY records a short list of usage events: which page or Studio module you opened and how long you actively used it, which site sent you here (its name only, plus any campaign tag in the link, never the full address), the country you are in, the kind of device, browser and operating system you use, which buttons and links you click (their type and short label, never the contents of your data), errors you run into, when you send us a bug report or suggestion, and that you did something worth counting, such as making a project, adding a dataset, training a model, running a pipeline or sending a Copilot message (only that it happened, never what was in it). We never record your files, datasets, code, prompts, API keys or anything you type into a field. File names, web addresses, email addresses and text in quotation marks are removed from error messages before they leave your browser.

**Device Information:** We collect information about the device you use to access DLWAY, including the hardware model, operating system and version, and browser type.

**Code and Project Data:** Files, code, and project data you create or upload in DLWAY are processed locally in your browser. We do not store your code on our servers unless you explicitly use our cloud save feature.

**Communications:** If you contact us for support or other inquiries, we collect the content of those communications.`,
  },
  {
    id: "how-we-use",
    title: "How We Use Your Information",
    content: `We use the information we collect to provide, maintain, and improve DLWAY, as well as to communicate with you.

**Service Delivery:** To operate, maintain, and provide the features and functionality of DLWAY.

**Product Improvement:** To understand how users interact with DLWAY, identify bugs, and improve performance and usability.

**Communications:** To send you technical notices, updates, security alerts, and support messages. With your consent, we may also send promotional communications.

**Analytics:** To see which parts of DLWAY are used, where errors happen and which steps trip people up, so we know what to fix first. Usage events are tied to a random identifier kept in your browser, not to your name or email address, and we do not build profiles of individual people. Separately, when you sign in or open the Studio our server notes that your account was used that day, and when you sign up it notes the day and, if you came from another site, which one. These are kept under a pseudonymous code made from the account with a secret key that only our server holds: the code does not show by itself whose it is, though our server could work out the code for a given account. They are never joined to the usage events, so no click or page visit is linked to anyone. Usage records are deleted automatically after 90 days to 13 months depending on their kind, and the daily account counts after about two years. The record of when you signed up and where you came from has no set deletion date. Your IP address is used to work out your country and to limit how many requests one address can send (held only in the server's memory for that); it is not written to our database.

**Security:** To detect, investigate, and prevent fraudulent transactions and other illegal activities and protect the rights and property of DLWAY and others.

**Legal Compliance:** To comply with applicable laws and regulations.`,
  },
  {
    id: "data-sharing",
    title: "Data Sharing",
    content: `We do not sell, rent, or trade your personal information to third parties for their marketing purposes.

**Service Providers:** We may share your information with third-party vendors and service providers that perform services on our behalf, such as hosting, customer support and analytics. Usage events are stored in our own database and are not sent to any analytics company. These providers are authorized to use your personal information only as necessary to provide these services.

**Business Transfers:** If DLWAY is involved in a merger, acquisition, or sale of all or a portion of its assets, your information may be transferred as part of that transaction.

**Legal Requirements:** We may disclose your information if required to do so by law or in response to valid requests by public authorities (e.g., a court or government agency).

**Protection of Rights:** We may disclose information where we believe it's necessary to investigate, prevent, or take action regarding illegal activities, fraud, or threats to the safety of any person.

**Aggregated Data:** We may share aggregated, non-personally identifiable information publicly and with our partners. For example, we may share information publicly to show trends about the general use of DLWAY.`,
  },
  {
    id: "security",
    title: "Security",
    content: `We take reasonable measures to help protect information about you from loss, theft, misuse, and unauthorized access, disclosure, alteration, and destruction.

**Encryption:** All data transmitted between your browser and our servers is encrypted using TLS (Transport Layer Security).

**Access Controls:** We restrict access to personal information to employees, contractors, and agents who need that information in order to process it on our behalf.

**Execution choices:** DLWAY runs Python locally in your browser via Pyodide (WebAssembly) by default. If you explicitly attach remote Jupyter compute, the code you run and any project files you choose to sync are transmitted to that Jupyter provider. Public-server relay mode also transmits the connection credential and execution data through DLWAY's backend while the request is processed. JavaScript and TensorFlow.js execution remain local unless a feature clearly says otherwise.

**Cloud storage:** When you connect a cloud bucket (Amazon S3 or a compatible store, Google Cloud Storage, Azure Blob Storage), your browser talks to the endpoint you entered directly. The access key, SAS or token you give is kept in your browser only, is used there to sign or authorise each request, and is sent to that storage provider and nowhere else. Nothing you read from or write to a bucket passes through DLWAY's servers.

**Incident Response:** We have procedures in place to respond to security incidents, including notifying affected users when required by applicable law.

Despite our safeguards, no method of transmission over the Internet or electronic storage is 100% secure. We cannot guarantee absolute security of your information.`,
  },
  {
    id: "cookies",
    title: "Cookies",
    content: `We use cookies and similar tracking technologies to track activity on DLWAY and hold certain information.

**Essential Cookies:** These cookies are necessary for DLWAY to function and cannot be switched off. They are usually only set in response to actions made by you such as logging in or setting your preferences.

**Analytics:** We do not use analytics cookies that follow you from site to site. Usage analytics keeps a random identifier in your browser's local storage, and no usage events are sent when you turn analytics off. When you arrive from another site, a small cookie named dlway_src holds that site's name (and any campaign tag) for one hour so that, if you sign up in that hour, the sign-up can be credited to it; it is set only while analytics is on. The daily count of accounts used is made by our server and is not changed by the switch in Settings, but accounts whose browser sends Do Not Track or Global Privacy Control are not counted. You can turn it off at any time in Settings, under Privacy. We also treat the Do Not Track and Global Privacy Control signals from your browser as a request to turn usage events off, and we do not collect usage events from the accounts our own team uses for testing.

**Preference Cookies:** These cookies allow DLWAY to remember choices you make (such as your preferred theme, light or dark mode) and provide enhanced, personalized features.

**How to Control Cookies:** Most web browsers allow some control of most cookies through the browser settings. To find out more about cookies and how to manage them, visit www.aboutcookies.org.`,
  },
  {
    id: "your-rights",
    title: "Your Rights",
    content: `Depending on your location, you may have certain rights regarding your personal information.

**Access:** You have the right to request access to the personal information we hold about you.

**Correction:** You have the right to request that we correct inaccurate or incomplete information about you.

**Deletion:** You have the right to request that we delete your personal information in certain circumstances.

**Data Portability:** You have the right to receive a copy of your personal information in a structured, machine-readable format.

**Objection:** You have the right to object to our processing of your personal information in certain circumstances.

**Withdrawal of Consent:** Where we process your personal information based on your consent, you have the right to withdraw that consent at any time.

To exercise any of these rights, please contact us at info@dlway.org. We will respond to your request within 30 days.`,
  },
  {
    id: "contact-us",
    title: "Contact Us",
    content: `If you have any questions about this Privacy Policy or our privacy practices, please contact us at:

**DLWAY Privacy Team**
Email: info@dlway.org
Address: DLWAY, Inc., Remote-first Company

For general support, reach out at info@dlway.org.

For GDPR-related inquiries (EU residents), please indicate this in your subject line and we will assign a dedicated privacy contact.`,
  },
  {
    id: "changes",
    title: "Changes to This Policy",
    content: `We may update this Privacy Policy from time to time. We will notify you of any changes by posting the new Privacy Policy on this page and updating the "Last Updated" date.

For significant changes, we will provide more prominent notice, such as an email notification to the address associated with your account.

Your continued use of DLWAY after the posting of changes constitutes your acceptance of such changes. We encourage you to review this Privacy Policy periodically to stay informed about how we are protecting your information.`,
  },
];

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
              <p className="text-xs text-muted-foreground">Last updated: November 30, 2026</p>
            </div>
            <p className="text-sm text-muted-foreground leading-relaxed mb-10">
              At DLWAY, we take your privacy seriously. This Privacy Policy explains how we collect, use, disclose, and safeguard your information when you use our browser-based AI development environment.
            </p>

            <div className="space-y-12">
              {sections.map((section, i) => (
                <section key={section.id} id={section.id}>
                  <div className="flex items-center gap-3 mb-4">
                    <span className="text-xs font-mono text-muted-foreground">{String(i + 1).padStart(2, "0")}</span>
                    <h2 className="text-lg font-bold">{section.title}</h2>
                  </div>
                  <div className="space-y-3">
                    {section.content.split("\n\n").map((para, j) => {
                      if (para.startsWith("**") && para.includes(":**")) {
                        const [head, ...rest] = para.split(":**");
                        return (
                          <div key={j}>
                            <span className="text-sm font-semibold">{head.replace("**", "")}:</span>
                            <span className="text-sm text-muted-foreground"> {rest.join(":**")}</span>
                          </div>
                        );
                      }
                      return <p key={j} className="text-sm text-muted-foreground leading-relaxed">{para}</p>;
                    })}
                  </div>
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
