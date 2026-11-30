// The page readers that keep a page on this computer (OCR plan P4): what a local server is sent and what comes back, which failures end a run, and the in-browser model's worker.
import { afterEach, describe, expect, it } from "vitest";
import { chatImageText, forgetSupport, LocalModelError } from "@/lib/ai/local/client";
import { browserReader, computerReader, repeatsItself } from "@/lib/research/ingestion/localReaders";
import { GLM_OCR, openGlm, setGlmWorkerForTests } from "@/lib/research/ingestion/glmModel";

type Sent = { url: string; body: Record<string, unknown>; init: RequestInit };

function server(answer: (body: Record<string, unknown>) => { status?: number; content?: string; text?: string }) {
  const sent: Sent[] = [];
  const fetch = async (url: string, init: RequestInit = {}) => {
    const body = JSON.parse(String(init.body));
    sent.push({ url, body, init });
    const { status = 200, content, text = "" } = answer(body);
    return status === 200 ? new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status }) : new Response(text, { status });
  };
  return { fetch, sent };
}

afterEach(() => {
  forgetSupport();
  setGlmWorkerForTests(null);
});

const image = { mime: "image/jpeg" as const, data: "/9j/AAAA" };
const signal = new AbortController().signal;

describe("a model on this computer", () => {
  it("is sent the page straight from the browser: the transcription rules, the local reading and the picture, without cookies", async () => {
    const s = server(() => ({ content: "```markdown\nThe learning rate is 1e-3.\n```" }));
    const reply = await computerReader("http://127.0.0.1:11434", "qwen3.5:9b", { fetch: s.fetch })(3, image, "The learning rate is le-3", signal);
    expect(reply).toEqual({ text: "The learning rate is 1e-3.", provider: "this computer", model: "qwen3.5:9b" });
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0].url).toBe("http://127.0.0.1:11434/v1/chat/completions");
    expect(s.sent[0].init.credentials).toBe("omit");
    expect(s.sent[0].body).toMatchObject({ model: "qwen3.5:9b", reasoning_effort: "none", max_tokens: 8000, temperature: 0, presence_penalty: 0 });
    const [system, user] = s.sent[0].body.messages as [{ content: string }, { content: [{ text: string }, { image_url: { url: string } }] }];
    expect(system.content).toContain("transcribe one page");
    expect(user.content[0].text).toContain("Transcribe page 3");
    expect(user.content[0].text).toContain("The learning rate is le-3");
    expect(user.content[1].image_url.url).toBe("data:image/jpeg;base64,/9j/AAAA");
  });

  it("does not keep half a page as the whole of it", async () => {
    const fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: "| 1 | 2 |" }, finish_reason: "length" }] }));
    await expect(computerReader("http://127.0.0.1:11434", "m", { fetch })(1, image, "", signal)).rejects.toMatchObject({ code: "bad-response", message: expect.stringContaining("longer than the model could write") });
  });

  it("is only ever on this computer", async () => {
    const s = server(() => ({ content: "x" }));
    await expect(computerReader("http://192.168.1.20:11434", "m", { fetch: s.fetch })(1, image, "", signal)).rejects.toMatchObject({ code: "not-local" });
    expect(s.sent).toHaveLength(0);
  });

  it("is asked again without reasoning_effort when it refuses the field, and says when the model takes no pictures", async () => {
    const quietOnly = server((body) => (body.reasoning_effort ? { status: 400, text: "unknown field" } : { content: "words" }));
    await expect(chatImageText({ origin: "http://localhost:1234", fetch: quietOnly.fetch }, { model: "m", system: "s", user: "u", imageUrl: "data:,", maxTokens: 10 })).resolves.toBe("words");
    const blind = server(() => ({ status: 400, text: "this model does not support images" }));
    await expect(chatImageText({ origin: "http://localhost:1235", fetch: blind.fetch }, { model: "m", system: "s", user: "u", imageUrl: "data:,", maxTokens: 10 })).rejects.toMatchObject({ code: "refused", message: expect.stringContaining("Does the model take images?") });
    const broken = server(() => ({ status: 500, text: "out of memory" }));
    // a server error on one page is that page's failure, not the end of the run
    await expect(chatImageText({ origin: "http://localhost:1236", fetch: broken.fetch }, { model: "m", system: "s", user: "u", imageUrl: "data:,", maxTokens: 10 })).rejects.toSatisfy((e: LocalModelError) => e.code === "bad-response");
  });
});

/** A worker that answers each message with what `reply` says, or never. */
function fakeWorker(reply: (message: { id: number; image: string; model: string }) => object[] | "silent") {
  const asked: { id: number; image: string; model: string }[] = [];
  let terminated = 0;
  setGlmWorkerForTests(() => {
    const worker = {
      onmessage: null as ((event: MessageEvent) => void) | null,
      onerror: null,
      postMessage(message: unknown) {
        const m = message as (typeof asked)[number];
        asked.push(m);
        const replies = reply(m);
        if (replies !== "silent") queueMicrotask(() => replies.forEach((r) => worker.onmessage?.({ data: { id: m.id, ...r } } as MessageEvent)));
      },
      terminate() {
        terminated++;
      },
    };
    return worker;
  });
  return { asked, terminated: () => terminated };
}

describe("a reading that loops", () => {
  it("is refused rather than kept as the page", async () => {
    const looped = ["| 50 | -4913 |", ...Array.from({ length: 40 }, () => "| 55 | -4911 |")].join("\n");
    expect(repeatsItself(looped)).toBe(true);
    expect(repeatsItself(["| a | 0 |", "| a | 0 |", "| a | 0 |"].join("\n"))).toBe(false);
    expect(repeatsItself("one line")).toBe(false);
    fakeWorker(() => [{ type: "done", result: looped }]);
    await expect(browserReader()(1, image, "", signal)).rejects.toThrow("repeating itself");
  });
});

describe("GLM-OCR in the browser", () => {
  it("reads page after page in one worker, reports its download, and frees it at the end", async () => {
    const w = fakeWorker((m) => [{ type: "progress", text: "Downloading 10%" }, { type: "done", result: `page ${m.id}` }]);
    const progress: string[] = [];
    const read = browserReader({ onProgress: (text) => progress.push(text) });
    expect(await read(1, image, "hint", signal)).toEqual({ text: "page 1", provider: "this browser", model: GLM_OCR.label });
    expect((await read(2, image, "hint", signal)).text).toBe("page 2");
    expect(w.asked.map((m) => [m.model, m.image])).toEqual([[GLM_OCR.id, "data:image/jpeg;base64,/9j/AAAA"], [GLM_OCR.id, "data:image/jpeg;base64,/9j/AAAA"]]);
    expect(progress).toContain("Downloading 10%");
    read.close();
    expect(w.terminated()).toBe(1);
  });

  it("stops the worker when cancelled, and does not wait for ever on one that never answers", async () => {
    const w = fakeWorker(() => "silent");
    const controller = new AbortController();
    const pending = openGlm().read("data:,", controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow("Cancelled");
    await expect(openGlm({ timeoutMs: 20 }).read("data:,", signal)).rejects.toThrow("did not answer");
    expect(w.terminated()).toBe(2);
  });

  it("says what the worker said went wrong", async () => {
    fakeWorker(() => [{ type: "error", message: "This GPU or browser lacks 16-bit shader support." }]);
    await expect(openGlm().read("data:,", signal)).rejects.toThrow("16-bit shader support");
  });
});
