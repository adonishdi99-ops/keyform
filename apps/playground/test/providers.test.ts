import { afterEach, describe, expect, it, vi } from "vitest";
import { checkUrl, connect, listModels, suggestModel, type Connection } from "../src/providers";

const c: Connection = { provider: "openai", url: "https://api.example.com/v1", key: "k", model: "m" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const says = (message: object) => json({ choices: [{ message: { role: "assistant", content: null, ...message } }] });
const calls = (args: string, extra = {}) => says({ tool_calls: [{ id: "1", type: "function", function: { name: "edit", arguments: args }, ...extra }] });

/** Answer requests in order, and keep what was sent. */
function server(...answers: Response[]) {
  const sent: { url: string; init: RequestInit; body: any }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    sent.push({ url, init, body: init.body ? JSON.parse(init.body as string) : null });
    return answers.shift()!;
  });
  return sent;
}
const edit = (execute: (input: any) => unknown) => ({ name: "edit", description: "Edits", inputSchema: { type: "object" }, execute });

afterEach(() => vi.unstubAllGlobals());

describe("checkUrl", () => {
  it("takes https, and http only on this computer", () => {
    expect(checkUrl(" https://a.com/v1/ ")).toEqual({ url: "https://a.com/v1" });
    expect(checkUrl("http://localhost:11434/v1")).toEqual({ url: "http://localhost:11434/v1" });
    for (const bad of ["http://a.com/v1", "a.com", "", "javascript:alert(1)", "https://user:pass@a.com", "http://localhost.evil.com"]) expect(checkUrl(bad), bad).toHaveProperty("problem");
  });
});

describe("asking an OpenAI-style AI", () => {
  it("runs the tools it calls and sends back what they said", async () => {
    const sent = server(calls('{"ops":[1]}', { extra_content: { signature: "x" } }), says({ content: "Done!" }));
    const execute = vi.fn(() => ({ ok: true }));
    const texts: string[] = [];
    const r = await connect(c)("hi", { tools: [edit(execute)], onText: ({ text }) => texts.push(text) });
    expect(r.text).toBe("Done!");
    expect(texts).toEqual(["Done!"]);
    expect(execute).toHaveBeenCalledWith({ ops: [1] });
    expect(sent[0]!.url).toBe("https://api.example.com/v1/chat/completions");
    expect(sent[0]!.init.headers).toMatchObject({ authorization: "Bearer k" });
    // Gemini rejects its own tool calls without the signature it put in them.
    expect(sent[1]!.body.messages[1].tool_calls[0].extra_content).toEqual({ signature: "x" });
    expect(sent[1]!.body.messages[2]).toEqual({ role: "tool", tool_call_id: "1", content: '{"ok":true}' });
  });

  it("tells the AI about broken arguments, unknown tools and tools that fail", async () => {
    const sent = server(calls("{oops"), calls("{}"), says({ tool_calls: [{ id: "2", function: { name: "nope", arguments: "{}" } }] }), says({ content: "ok" }));
    await connect(c)("hi", {
      tools: [
        edit(() => {
          throw new Error("no such layer");
        }),
      ],
    });
    const told = sent[3]!.body.messages.filter((m: any) => m.role === "tool").map((m: any) => m.content);
    expect(told).toEqual([expect.stringContaining("valid JSON"), "no such layer", expect.stringContaining("no tool called nope")]);
  });

  it("goes on without the picture if the model can't see", async () => {
    const sent = server(json({ error: { message: "no images" } }, 400), says({ content: "ok" }));
    const r = await connect(c)("hi", { images: [new Blob(["abc"], { type: "image/jpeg" })] });
    expect(r.text).toBe("ok");
    expect(sent[0]!.body.messages[0].content[1].image_url.url).toBe("data:image/jpeg;base64,YWJj");
    expect(sent[1]!.body.messages[0].content).toMatch(/^hi\n\n\(The picture couldn't/);
  });

  it("explains what went wrong", async () => {
    server(json({ error: { message: "bad key" } }, 401));
    await expect(connect(c)("hi")).rejects.toThrow(/didn't accept the key.*bad key/);
    server(json([{ error: { message: "slow down" } }], 429));
    await expect(connect(c)("hi")).rejects.toThrow(/Wait a minute.*slow down/);
  });

  it("says it's too big in a whole sentence, with the numbers, and without waiting", async () => {
    const groq = { ...c, provider: "groq", model: "qwen/qwen3.8-27b" };
    const said = "Request too large for model `qwen/qwen3.8-27b` in organization `org_01abc` service tier `on_demand` on input tokens per minute (ITPM): Limit 7000, Requested 10415, please reduce your message size and try again. Need more tokens? Upgrade today.";
    const picture = { images: [new Blob(["abc"], { type: "image/jpeg" })] };
    // First without the picture, then it gives up.
    const sent = server(json({ error: { message: said } }, 413), json({ error: { message: said } }, 413));
    const error: any = await connect(groq)("hi", picture).catch((e) => e);
    expect(sent).toHaveLength(2);
    expect(error.tooBig).toBe(true);
    expect(error.message).toBe("This scene is too big to send to “qwen/qwen3.8-27b” on Groq in one go. It takes 7,000 tokens at most, and this was 10,415. Pick another model or AI, or use a picture with fewer parts.");
    // OpenAI says the same with the code for "slow down".
    server(json({ error: { message: "Request too large for gpt-5 on tokens per min (TPM): Limit 10000, Requested 12000." } }, 429));
    expect(await connect(c)("hi").catch((e) => e)).toMatchObject({ tooBig: true });
  });

  it("never cuts what a provider said in the middle of a sentence", async () => {
    server(json({ error: { message: `${"First things first. ".repeat(10)}${"and so on ".repeat(60)}` } }, 400));
    expect((await connect(c)("hi").catch((e) => e)).message).toMatch(/first\.$/);
    server(json({ error: { message: "word ".repeat(200) } }, 400));
    expect((await connect(c)("hi").catch((e) => e)).message).toMatch(/word…$/);
  });

  it("waits when asked to for a moment, but not when the credit is gone", async () => {
    const sent = server(json({ error: { message: "Please try again in 20ms." } }, 429), says({ content: "ok" }));
    expect((await connect(c)("hi")).text).toBe("ok");
    expect(sent).toHaveLength(2);
    const gone = server(json({ error: { message: "You exceeded your current quota" } }, 429));
    await expect(connect(c)("hi")).rejects.toThrow(/check your credit/);
    expect(gone).toHaveLength(1);
  });

  it("tries again by itself when the AI is overloaded, then names the model", async () => {
    vi.useFakeTimers();
    try {
      const busy = () => json([{ error: { message: "This model is overloaded." } }], 503);
      const sent = server(busy(), busy(), says({ content: "ok" }), busy(), busy(), busy());
      const first = connect(c)("hi");
      await vi.runAllTimersAsync();
      expect((await first).text).toBe("ok");
      const second = connect(c)("hi").catch((e) => e);
      await vi.runAllTimersAsync();
      expect((await second).message).toMatch(/can't run “m” right now.*pick another model.*overloaded/);
      expect(sent).toHaveLength(6);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says so when a model is made for something else", async () => {
    for (const [status, said] of [
      [404, "This is not a chat model and thus not supported in the v1/chat/completions endpoint."],
      [404, "No endpoints found that support tool use."],
      [400, "Function calling is not enabled for models/veo"],
      [400, "`tool calling` is not supported with this model"],
    ] as const) {
      server(json({ error: { message: said } }, status));
      expect((await connect(c)("hi").catch((e) => e)).message, said).toMatch(/“m” can't do this job/);
    }
  });

  it("stops a model that never finishes", async () => {
    server(...Array.from({ length: 40 }, () => calls("{}")));
    const execute = vi.fn(() => ({ ok: false }));
    await expect(connect(c)("hi", { tools: [edit(execute)] })).rejects.toThrow(/too many tries/);
    expect(execute).toHaveBeenCalledTimes(16);
  });
});

describe("listModels", () => {
  const list = async (provider: string, ids: string[]) => {
    server(json({ data: ids.map((id) => ({ id })) }));
    return listModels({ ...c, provider });
  };

  it("leaves out Google's models for video, voice, pictures and other jobs", async () => {
    const good = ["gemini-4-carbon", "gemini-4-neon", "gemini-helium", "gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.1-flash-lite-preview", "gemini-flash-latest", "gemma-4-31b-it"];
    const bad = ["veo-3.0-generate-001", "imagen-4.0-generate-001", "lyria-4", "gemini-omni-1.2-flash", "gemini-3.8-flash-tts", "gemini-nano-banana-3", "gemini-3.1-flash-image", "gemini-live-1", "gemini-4-live", "gemini-4-live-translate", "gemini-transcribe-1", "gemini-embedding-2", "gemini-decision-2", "gemini-robotics-er-2-preview", "gemini-2.5-flash-native-audio-preview-12-2025", "gemini-2.5-computer-use-preview-10-2025", "deep-research-preview-04-2026", "antigravity-preview-09-2026", "aqa"];
    expect(await list("google", [...bad, ...good].map((id) => `models/${id}`))).toEqual(good);
  });

  it("leaves out OpenAI's models that don't chat here, and keeps names that only look alike", async () => {
    const good = ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6-luna", "gpt-5.4-mini", "chat-latest"];
    const bad = ["gpt-5.5-pro", "gpt-6.2-cyber", "gpt-image-2.6-flare", "gpt-live-1.2", "gpt-realtime-2.1", "gpt-audio-1.5", "gpt-transcribe", "sora-2", "tts-1", "whisper-1", "omni-moderation-latest", "text-embedding-3-large"];
    expect(await list("openai", [...bad, ...good])).toEqual(good);
    expect(await list("openrouter", ["nvidia/nemotron-3-nano-omni", "a/olive-7b", "b/x-pro"])).toHaveLength(3);
  });

  it("lists what can chat and use tools, newest first", async () => {
    server(
      json({
        data: [
          { id: "old", created: 1 },
          { id: "whisper-1", created: 9 },
          { id: "models/new", created: 5 },
          { id: "toolless", created: 7, supported_parameters: ["temperature"] },
        ],
      }),
    );
    expect(await listModels(c)).toEqual(["new", "old"]);
  });
  it("only picks a model by itself where there's an obvious one", () => {
    expect(suggestModel(c, ["a", "b"])).toBe("");
    expect(suggestModel(c, ["a"])).toBe("a");
    expect(suggestModel(c, ["m", "b"])).toBe("m");
  });
});
