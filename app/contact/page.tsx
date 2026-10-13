"use client";

import { useState } from "react";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { Mail, Clock, MessageSquare, Github, Twitter } from "lucide-react";
import { toast } from "sonner";
import Link from "next/link";
import { CONTACT_EMAIL, SUPPORT_EMAIL } from "@/lib/site";

const subjects = ["General", "Support", "Partnership", "Press", "Bug Report"];

export default function Contact() {
  const [form, setForm] = useState({ name: "", email: "", subject: "General", message: "" });
  const [sending, setSending] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name || !form.email || !form.message) {
      toast.error("Please fill in all required fields.");
      return;
    }
    setSending(true);
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to send message.");
      }
      toast.success("Message sent! We'll get back to you within 24 hours.");
      setForm({ name: "", email: "", subject: "General", message: "" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to send message.");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navbar />
      <main className="flex-1 pt-24 pb-20">
        <div className="max-w-5xl mx-auto px-6">
          <div className="mb-12 text-center">
            <h1 className="font-display text-4xl font-bold tracking-tight mb-3">Get in Touch</h1>
            <p className="text-muted-foreground">Have a question, idea, or partnership in mind? We&apos;d love to hear from you.</p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-5 gap-8">
            {/* Form */}
            <div className="lg:col-span-3">
              <div className="border border-border rounded-2xl p-7">
                <h2 className="text-base font-semibold mb-5">Send a Message</h2>
                <form onSubmit={handleSubmit} className="space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="contact-name" className="block text-xs font-medium mb-1.5">Name <span className="text-destructive">*</span></label>
                      <input
                        id="contact-name"
                        name="name"
                        autoComplete="name"
                        value={form.name}
                        onChange={e => setForm(p => ({ ...p, name: e.target.value }))}
                        placeholder="Your name"
                        className="w-full px-3 py-2 text-sm border border-border rounded-md bg-background outline-none focus:border-primary transition-colors"
                      />
                    </div>
                    <div>
                      <label htmlFor="contact-email" className="block text-xs font-medium mb-1.5">Email <span className="text-destructive">*</span></label>
                      <input
                        id="contact-email"
                        name="email"
                        autoComplete="email"
                        type="email"
                        value={form.email}
                        onChange={e => setForm(p => ({ ...p, email: e.target.value }))}
                        placeholder="you@example.com"
                        className="w-full px-3 py-2 text-sm border border-border rounded-md bg-background outline-none focus:border-primary transition-colors"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="contact-subject" className="block text-xs font-medium mb-1.5">Subject</label>
                    <select
                      id="contact-subject"
                      name="subject"
                      value={form.subject}
                      onChange={e => setForm(p => ({ ...p, subject: e.target.value }))}
                      className="w-full px-3 py-2 text-sm border border-border rounded-md bg-background outline-none focus:border-primary transition-colors"
                    >
                      {subjects.map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="contact-message" className="block text-xs font-medium mb-1.5">Message <span className="text-destructive">*</span></label>
                    <textarea
                      id="contact-message"
                      name="message"
                      value={form.message}
                      onChange={e => setForm(p => ({ ...p, message: e.target.value }))}
                      placeholder="Tell us what's on your mind..."
                      rows={6}
                      className="w-full px-3 py-2 text-sm border border-border rounded-md bg-background outline-none focus:border-primary transition-colors resize-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={sending}
                    className="w-full py-2.5 bg-primary text-primary-foreground text-sm font-medium rounded-md hover:bg-primary/90 disabled:opacity-50 transition-colors"
                  >
                    {sending ? "Sending…" : "Send Message"}
                  </button>
                </form>
              </div>
            </div>

            {/* Info */}
            <div className="lg:col-span-2 space-y-4">
              <div className="border border-border rounded-xl p-5">
                <div className="flex items-center gap-3 mb-3">
                  <div className="h-8 w-8 rounded-lg bg-primary/10 flex items-center justify-center">
                    <Mail className="h-4 w-4 text-primary" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold">General Inquiries</p>
                    <a href={`mailto:${CONTACT_EMAIL}`} className="text-xs text-muted-foreground hover:text-primary transition-colors">
                      {CONTACT_EMAIL}
                    </a>
                  </div>
                </div>
              </div>
              <div className="border border-border rounded-xl p-5">
                <div className="flex items-center gap-3 mb-3">
                  <div className="h-8 w-8 rounded-lg bg-primary/10 flex items-center justify-center">
                    <MessageSquare className="h-4 w-4 text-primary" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold">Support, bugs and ideas</p>
                    <a href={`mailto:${SUPPORT_EMAIL}`} className="block text-xs text-muted-foreground hover:text-primary transition-colors">
                      {SUPPORT_EMAIL}
                    </a>
                    <Link href="/feedback" className="mt-0.5 block text-xs text-primary hover:underline">
                      Or use the bug report and suggestion form
                    </Link>
                  </div>
                </div>
              </div>
              <div className="border border-border rounded-xl p-5">
                <div className="flex items-center gap-3">
                  <div className="h-8 w-8 rounded-lg bg-primary/10 flex items-center justify-center">
                    <Clock className="h-4 w-4 text-primary" />
                  </div>
                  <div>
                    <p className="text-xs font-semibold">Response Time</p>
                    <p className="text-xs text-muted-foreground">Within 24 hours</p>
                  </div>
                </div>
              </div>
              <div className="border border-border rounded-xl p-5">
                <p className="text-xs font-semibold mb-3">Follow Us</p>
                <div className="flex gap-3">
                  <a href="https://twitter.com" target="_blank" rel="noreferrer" aria-label="Twitter" className="h-8 w-8 rounded-lg border border-border flex items-center justify-center hover:border-primary hover:text-primary text-muted-foreground transition-colors">
                    <Twitter className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                  <a href="https://github.com" target="_blank" rel="noreferrer" aria-label="GitHub" className="h-8 w-8 rounded-lg border border-border flex items-center justify-center hover:border-primary hover:text-primary text-muted-foreground transition-colors">
                    <Github className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
