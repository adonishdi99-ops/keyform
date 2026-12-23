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

  it("stops a model that never finishes", async () => {
    server(...Array.from({ length: 40 }, () => calls("{}")));
    const execute = vi.fn(() => ({ ok: false }));
    await expect(connect(c)("hi", { tools: [edit(execute)] })).rejects.toThrow(/too many tries/);
    expect(execute).toHaveBeenCalledTimes(16);
  });
});

describe("listModels", () => {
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
