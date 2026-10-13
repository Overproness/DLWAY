// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { scrubText } from "../../lib/analytics/sanitize";
import { isExcludedAccount, parseExclusions } from "../../lib/analytics/exclusion";
import { batchSchema, normalizeEvent } from "../../lib/analytics/events";
import { analyticsConfig, analyticsEnabledFor, buildPostHogBatch, forwardToPostHog } from "../../lib/analytics/server";
import { createModuleTimer } from "../../lib/analytics/moduleTimer";
import { createRageDetector, describeClick } from "../../lib/analytics/clicks";
import { analyticsModuleFor } from "../../lib/analytics/moduleOf";
import { createAnalyticsClient } from "../../lib/analytics/client";
import { analyticsAllowedHere, browserAsksNotToTrack } from "../../lib/analytics/preference";

describe("scrubText", () => {
  it("removes what could identify a person, a file or a secret", () => {
    expect(scrubText('Failed to parse "patients 2024.csv"')).toBe("Failed to parse <text>");
    expect(scrubText("Cannot read C:\\Users\\ada\\data\\sales.csv")).toContain("<path>");
    expect(scrubText("could not open /home/ada/projects/x/data")).toBe("could not open <path>");
    expect(scrubText("sales_2024.xlsx is locked")).toBe("<file> is locked");
    expect(scrubText("email ada@example.com failed")).toBe("email <email> failed");
    expect(scrubText("GET https://api.example.com/v1/users?id=7 failed")).toBe("GET <url> failed");
    expect(scrubText("bad key sk-abcdefghijklmnopqrstuvwxyz0123456789")).toBe("bad key <id>");
    expect(scrubText("row 12345678 broke")).toBe("row <number> broke");
  });

  it("keeps ordinary messages and limits length", () => {
    expect(scrubText("Failed to fetch")).toBe("Failed to fetch");
    const long = scrubText("word ".repeat(100), 40);
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long.endsWith("...")).toBe(true);
  });

  it("handles errors and missing values", () => {
    expect(scrubText(new Error("Out of memory"))).toBe("Out of memory");
    expect(scrubText(null)).toBe("");
    expect(scrubText(undefined)).toBe("");
  });
});

describe("account exclusion", () => {
  const list = parseExclusions("Admin@Example.com, *@dlway.org  uid:user-42;test@x.io");

  it("reads a list written with commas, spaces or semicolons, ignoring case", () => {
    expect(list).toEqual(["admin@example.com", "*@dlway.org", "uid:user-42", "test@x.io"]);
    expect(parseExclusions(undefined)).toEqual([]);
  });

  it("matches an email, a whole domain and an account id", () => {
    expect(isExcludedAccount({ email: "ADMIN@example.com" }, list)).toBe(true);
    expect(isExcludedAccount({ email: "ada@dlway.org" }, list)).toBe(true);
    expect(isExcludedAccount({ userId: "USER-42" }, list)).toBe(true);
    expect(isExcludedAccount({ email: "test@x.io" }, list)).toBe(true);
  });

  it("leaves everyone else in, and does not match part of a domain", () => {
    expect(isExcludedAccount({ email: "ada@example.com" }, list)).toBe(false);
    expect(isExcludedAccount({ email: "ada@notdlway.org" }, list)).toBe(false);
    expect(isExcludedAccount({ email: "ada@dlway.org.evil.com" }, list)).toBe(false);
    expect(isExcludedAccount({}, list)).toBe(false);
    expect(isExcludedAccount({ email: "ada@example.com" }, [])).toBe(false);
  });

  it("supports the @domain form", () => {
    expect(isExcludedAccount({ email: "a@corp.com" }, parseExclusions("@corp.com"))).toBe(true);
  });
});

describe("normalizeEvent", () => {
  it("keeps only the details an event is allowed to carry", () => {
    const event = normalizeEvent({ name: "ui_click", props: { module: "dashboard", role: "button", label: "Export PNG", secret: "x", url: "https://a.b" } })!;
    expect(event.properties).toEqual({ module: "dashboard", role: "button", label: "Export PNG" });
  });

  it("leaves out a detail that was not given", () => {
    expect(normalizeEvent({ name: "module_view", props: { module: "dashboard" } })!.properties).toEqual({ module: "dashboard" });
  });

  it("drops an event that is not on the list", () => {
    expect(normalizeEvent({ name: "keystrokes", props: {} })).toBeNull();
    expect(normalizeEvent({ name: "__proto__" })).toBeNull();
    expect(normalizeEvent({ name: "toString" })).toBeNull();
  });

  it("turns an unknown module into other and scrubs messages and labels", () => {
    const event = normalizeEvent({ name: "client_error", props: { module: "my-secret-project", kind: "Error!!", message: 'Cannot open "salaries.csv"' } })!;
    expect(event.properties).toEqual({ module: "other", kind: "error", message: "Cannot open <text>" });
  });

  it("bounds seconds", () => {
    expect(normalizeEvent({ name: "module_time", props: { module: "data-hub", seconds: 999999 } })!.properties.seconds).toBe(86400);
    expect(normalizeEvent({ name: "module_time", props: { module: "data-hub", seconds: -5 } })!.properties.seconds).toBe(0);
    expect(normalizeEvent({ name: "module_time", props: { module: "data-hub", seconds: "abc" } })!.properties.seconds).toBeUndefined();
  });
});

describe("batchSchema", () => {
  const id = "aaaaaaaa-bbbb-cccc";
  it("accepts a small batch", () => {
    expect(batchSchema.safeParse({ anonId: id, sessionId: id, events: [{ name: "module_view", props: { module: "dashboard" } }] }).success).toBe(true);
  });
  it("rejects bad ids, empty and oversized batches", () => {
    expect(batchSchema.safeParse({ anonId: "x", sessionId: id, events: [{ name: "a" }] }).success).toBe(false);
    expect(batchSchema.safeParse({ anonId: id, sessionId: id, events: [] }).success).toBe(false);
    expect(batchSchema.safeParse({ anonId: id, sessionId: id, events: Array.from({ length: 26 }, () => ({ name: "a" })) }).success).toBe(false);
  });
});

describe("server", () => {
  const config = analyticsConfig({ POSTHOG_API_KEY: "phc_test", ANALYTICS_EXCLUDED_ACCOUNTS: "admin@example.com" });
  const batch = { anonId: "aaaaaaaa-1", sessionId: "bbbbbbbb-2", events: [{ name: "module_view", props: { module: "dashboard" }, at: 1000 }, { name: "nope", props: {} }] };

  it("is off without a key, and for an excluded account", () => {
    expect(analyticsEnabledFor(analyticsConfig({}), null)).toBe(false);
    expect(analyticsEnabledFor(config, null)).toBe(true);
    expect(analyticsEnabledFor(config, { email: "ada@example.com" })).toBe(true);
    expect(analyticsEnabledFor(config, { email: "Admin@Example.com" })).toBe(false);
  });

  it("defaults to the EU host and trims trailing slashes", () => {
    expect(analyticsConfig({ POSTHOG_API_KEY: "k" }).host).toBe("https://eu.i.posthog.com");
    expect(analyticsConfig({ POSTHOG_API_KEY: "k", POSTHOG_HOST: "https://us.i.posthog.com//" }).host).toBe("https://us.i.posthog.com");
  });

  it("builds an anonymous batch from allowed events only", () => {
    const now = 2000;
    const body = buildPostHogBatch(config, batch, now, "PK");
    expect(body.batch).toHaveLength(1);
    expect(body.batch[0]).toMatchObject({ event: "module_view", distinct_id: "aaaaaaaa-1" });
    expect(body.batch[0].properties).toMatchObject({ module: "dashboard", $session_id: "bbbbbbbb-2", $process_person_profile: false, $geoip_disable: true, country: "PK" });
    expect(Object.keys(body.batch[0].properties).some((k) => /email|ip$/i.test(k))).toBe(false);
  });

  it("ignores a timestamp that is far in the past or the future", () => {
    const old = buildPostHogBatch(config, { ...batch, events: [{ name: "module_view", at: 1 }] }, 10 * 86400000);
    expect(old.batch[0].timestamp).toBe(new Date(10 * 86400000).toISOString());
  });

  it("forwards to PostHog and survives a failure", async () => {
    const ok = vi.fn<(url: string) => Promise<Response>>(async () => ({ ok: true }) as Response);
    expect(await forwardToPostHog(config, batch, "PK", ok as unknown as typeof fetch)).toBe(true);
    expect(ok.mock.calls[0][0]).toBe("https://eu.i.posthog.com/batch/");
    const fail = vi.fn(async () => {
      throw new Error("network");
    });
    expect(await forwardToPostHog(config, batch, null, fail as unknown as typeof fetch)).toBe(false);
    expect(await forwardToPostHog(analyticsConfig({}), batch, null, ok as unknown as typeof fetch)).toBe(false);
  });
});

describe("module timer", () => {
  const setup = (idleMs = 60_000) => {
    let t = 0;
    const out: [string, number][] = [];
    const timer = createModuleTimer({ now: () => t, emit: (m, s) => out.push([m, s]), idleMs });
    return { timer, out, at: (ms: number) => (t = ms) };
  };

  it("reports the time spent in a module when the person leaves it", () => {
    const { timer, out, at } = setup();
    timer.enter("dashboard");
    at(30_000);
    timer.activity();
    at(40_000);
    timer.enter("data-hub");
    expect(out).toEqual([["dashboard", 40]]);
  });

  it("stops counting while the tab is hidden", () => {
    const { timer, out, at } = setup();
    timer.enter("dashboard");
    at(10_000);
    timer.setVisible(false);
    at(500_000);
    timer.setVisible(true);
    at(505_000);
    timer.activity();
    timer.flush();
    expect(out).toEqual([["dashboard", 15]]);
  });

  it("stops counting after the person goes idle", () => {
    const { timer, out, at } = setup(60_000);
    timer.enter("model-builder");
    at(10_000);
    timer.activity();
    at(3_600_000);
    timer.flush();
    expect(out).toEqual([["model-builder", 70]]);
  });

  it("does not report a visit shorter than a second, or the same module twice", () => {
    const { timer, out, at } = setup();
    timer.enter("a");
    at(400);
    timer.enter("a");
    timer.enter("b");
    expect(out).toEqual([]);
  });
});

describe("describeClick", () => {
  const click = (html: string, selector: string) => {
    document.body.innerHTML = html;
    return describeClick(document.querySelector(selector));
  };

  it("names a button by its label", () => {
    expect(click("<button>Export PNG</button>", "button")).toEqual({ role: "button", label: "Export PNG" });
  });

  it("uses a click inside a button's icon or text", () => {
    expect(click("<button aria-label='Zoom in'><svg><path id='p'/></svg></button>", "#p")).toEqual({ role: "button", label: "Zoom in" });
  });

  it("reports links and tabs", () => {
    expect(click("<a href='/docs'>Docs</a>", "a")).toEqual({ role: "link", label: "Docs" });
    expect(click("<div role='tab'>Add column</div>", "div")).toEqual({ role: "tab", label: "Add column" });
  });

  it("scrubs file names out of labels", () => {
    expect(click("<button aria-label='Actions for iris.csv'>...</button>", "button")?.label).toBe("Actions for <file>");
  });

  it("leaves the label out where the text is the person's own content", () => {
    expect(click("<table><tbody><tr><td><button>Alice Smith</button></td></tr></tbody></table>", "button")).toEqual({ role: "button", label: "" });
    expect(click("<div role='listbox'><div role='option'>patients</div></div>", "[role=option]")).toEqual({ role: "option", label: "" });
    expect(click("<div data-analytics='off'><button>Secret thing</button></div>", "button")?.label).toBe("");
  });

  it("ignores long text and clicks that are not on a control", () => {
    expect(click(`<button>${"long text ".repeat(10)}</button>`, "button")?.label).toBe("");
    expect(click("<p>just text</p>", "p")).toBeNull();
    expect(describeClick(null)).toBeNull();
  });

  it("skips controls marked as ignored", () => {
    expect(click("<div data-analytics='ignore'><button>x</button></div>", "button")).toBeNull();
  });
});

describe("rage clicks", () => {
  it("fires on the third fast click in the same place", () => {
    let t = 0;
    const rage = createRageDetector({ now: () => t });
    expect(rage.record(10, 10, "button:Run")).toBe(false);
    t = 200;
    expect(rage.record(12, 11, "button:Run")).toBe(false);
    t = 400;
    expect(rage.record(11, 10, "button:Run")).toBe(true);
    t = 500;
    expect(rage.record(11, 10, "button:Run")).toBe(false);
  });

  it("does not fire for slow clicks, far apart clicks or different controls", () => {
    let t = 0;
    const rage = createRageDetector({ now: () => t });
    rage.record(10, 10, "a");
    t = 1500;
    rage.record(10, 10, "a");
    t = 3000;
    expect(rage.record(10, 10, "a")).toBe(false);
    t = 3100;
    expect(rage.record(300, 300, "a")).toBe(false);
    t = 3200;
    expect(rage.record(10, 10, "b")).toBe(false);
  });
});

describe("analyticsModuleFor", () => {
  it("names the Studio module, and the website for everything else", () => {
    expect(analyticsModuleFor("/studio/dashboard")).toBe("dashboard");
    expect(analyticsModuleFor("/studio/datahub")).toBe("data-hub");
    expect(analyticsModuleFor("/studio/settings/copilot")).toBe("settings");
    expect(analyticsModuleFor("/docs")).toBe("website");
    expect(analyticsModuleFor(null)).toBe("website");
  });

  it("falls back to projects for the bare Studio root", () => {
    expect(analyticsModuleFor("/studio")).toBe("projects");
  });
});

describe("analytics client", () => {
  const setup = () => {
    const sent: { events: { name: string; props?: Record<string, unknown> }[] }[] = [];
    const timers: (() => void)[] = [];
    const client = createAnalyticsClient({
      anonId: "aaaaaaaa-1",
      sessionId: "bbbbbbbb-2",
      now: () => 5,
      setTimer: (fn) => timers.push(fn) - 1,
      clearTimer: () => {},
      send: (batch) => sent.push(batch),
    });
    return { client, sent, timers };
  };

  it("holds events until the server says collection is on", () => {
    const { client, sent, timers } = setup();
    client.track("module_view", { module: "dashboard" });
    expect(sent).toEqual([]);
    expect(timers).toHaveLength(0);
    client.setEnabled(true);
    expect(timers).toHaveLength(1);
    timers[0]();
    expect(sent).toHaveLength(1);
    expect(sent[0].events[0]).toMatchObject({ name: "module_view", props: { module: "dashboard" } });
  });

  it("forgets what was waiting, and records nothing more, when collection is off", () => {
    const { client, sent } = setup();
    client.track("module_view", { module: "dashboard" });
    client.setEnabled(false);
    client.track("module_view", { module: "dashboard" });
    client.setEnabled(true);
    client.flush();
    expect(sent).toEqual([]);
    expect(client.queued()).toBe(0);
  });

  it("drops events that are not on the list and details that are not allowed", () => {
    const { client, sent } = setup();
    client.setEnabled(true);
    client.track("not_real" as never, {});
    client.track("ui_click", { module: "dashboard", role: "button", label: "Run", password: "hunter2" });
    client.flush();
    expect(sent).toHaveLength(1);
    expect(sent[0].events).toHaveLength(1);
    expect(sent[0].events[0].props).toEqual({ module: "dashboard", role: "button", label: "Run" });
  });

  it("sends a full batch at once and keeps the queue bounded", () => {
    const { client, sent } = setup();
    client.setEnabled(true);
    for (let i = 0; i < 20; i++) client.track("module_view", { module: "dashboard" });
    expect(sent).toHaveLength(1);
    expect(sent[0].events).toHaveLength(20);
    const offline = setup();
    for (let i = 0; i < 300; i++) offline.client.track("module_view", { module: "dashboard" });
    expect(offline.client.queued()).toBe(100);
  });
});

describe("preference", () => {
  it("lets the person's own choice win over Do Not Track", () => {
    expect(analyticsAllowedHere("off", false)).toBe(false);
    expect(analyticsAllowedHere("on", true)).toBe(true);
    expect(analyticsAllowedHere(null, true)).toBe(false);
    expect(analyticsAllowedHere(null, false)).toBe(true);
  });

  it("reads Do Not Track and Global Privacy Control", () => {
    expect(browserAsksNotToTrack({ doNotTrack: "1" })).toBe(true);
    expect(browserAsksNotToTrack({ doNotTrack: null, globalPrivacyControl: true })).toBe(true);
    expect(browserAsksNotToTrack({ doNotTrack: "0" })).toBe(false);
  });
});
