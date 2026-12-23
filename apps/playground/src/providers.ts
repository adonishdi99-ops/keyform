import type { Sample } from "./agent";

/**
 * Bring your own AI: talks to a provider, or to a model on this computer, straight
 * from the browser. There's no Keyform server in between, so a key only ever goes
 * to the provider it belongs to.
 */

export interface Provider {
  id: string;
  name: string;
  /** Where it answers. Empty: the person fills it in. */
  url: string;
  /** Runs on this computer, so it needs no key. */
  local?: boolean;
  /** Takes little at once: a free plan with a small limit a minute, or a model on a home computer. */
  brief?: boolean;
  /** Where to make a key. */
  keys?: string;
}

export const PROVIDERS: Provider[] = [
  { id: "openai", name: "OpenAI", url: "https://api.openai.com/v1", keys: "https://platform.openai.com/api-keys" },
  { id: "anthropic", name: "Anthropic (Claude)", url: "https://api.anthropic.com", keys: "https://platform.claude.com/settings/keys" },
  { id: "google", name: "Google (Gemini)", url: "https://generativelanguage.googleapis.com/v1beta/openai", keys: "https://aistudio.google.com/apikey" },
  { id: "openrouter", name: "OpenRouter", url: "https://openrouter.ai/api/v1", keys: "https://openrouter.ai/keys" },
  { id: "groq", name: "Groq", url: "https://api.groq.com/openai/v1", brief: true, keys: "https://console.groq.com/keys" },
  { id: "ollama", name: "Ollama, on this computer", url: "http://localhost:11434/v1", local: true, brief: true },
  { id: "lmstudio", name: "LM Studio, on this computer", url: "http://localhost:1234/v1", local: true, brief: true },
  { id: "other", name: "Something else", url: "" },
];

export interface Connection {
  provider: string;
  url: string;
  key: string;
  model: string;
}

/** A message meant for the person, not for a developer. */
export class ProviderError extends Error {
  readonly plain = true;
  /** It was too much at once. Less of it might work. */
  tooBig = false;
}

/** Enough for a careful job, few enough that a confused model can't run up a bill. */
const MAX_ROUNDS = 16;

const providerOf = (c: Pick<Connection, "provider">) => PROVIDERS.find((p) => p.id === c.provider) ?? PROVIDERS.at(-1)!;
const nameOf = (c: Pick<Connection, "provider">) => (c.provider === "other" ? "The AI" : providerOf(c).name.replace(/ \(.*|, on.*/, ""));

/** The address without a slash at the end, or what's wrong with it. A key must never travel unencrypted. */
export function checkUrl(url: string): { url: string } | { problem: string } {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return { problem: "Enter the full address, like https://example.com/v1." };
  }
  const here = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && here)) return { problem: "The address must start with https://, unless it's on this computer." };
  if (u.username || u.password) return { problem: "Leave names and passwords out of the address." };
  return { url: `${u.origin}${u.pathname}`.replace(/\/+$/, "") };
}

/** What a provider said, whole sentences only: half a message helps nobody. */
function quote(said: string): string {
  const text = said.replace(/\s+/g, " ").trim();
  if (text.length <= 400) return text;
  const start = text.slice(0, 400);
  const end = Math.max(start.lastIndexOf(". "), start.lastIndexOf("! "), start.lastIndexOf("? "));
  return end > 0 ? start.slice(0, end + 1) : `${start.slice(0, start.lastIndexOf(" "))}…`;
}

/** Providers say this with different codes. Some also use them for "wait a moment", which is something else. */
const TOO_BIG = /too large|too long|context.?(length|window)|reduce (the length|your (message|prompt))/i;

/** A model for something else, like making videos or speech, that got past the list. */
const CANT_CHAT = /not a chat model|not supported (for|in|with) (generatecontent|the v1\/chat|chat)|only supported in v1\/responses|(tools?|function.?calling|tool use|developer instruction)\b.{0,40}\b(not (supported|enabled)|unsupported)|(does not|doesn't) support.{0,20}\b(tools?|function|chat)|no endpoints found that support tool/i;

function tooBig(c: Connection, said: string): ProviderError {
  const n = /limit:? ([\d,]+).*?requested:? ([\d,]+)/i.exec(said);
  const count = (s: string) => Number(s.replace(/,/g, "")).toLocaleString("en-US");
  const numbers = n ? ` It takes ${count(n[1]!)} tokens at most, and this was ${count(n[2]!)}.` : "";
  const error = new ProviderError(`This scene is too big to send to “${c.model}”${c.provider === "other" ? "" : ` on ${nameOf(c)}`} in one go.${numbers} Pick another model or AI, or use a picture with fewer parts.`);
  error.tooBig = true;
  return error;
}

function explain(c: Connection, status: number | undefined, detail = ""): ProviderError {
  const name = nameOf(c);
  const said = detail ? ` It said: ${quote(detail)}` : "";
  if (status === undefined) {
    if (c.provider === "ollama") {
      return new ProviderError(`Can't reach Ollama. Check that it's running and lets this page in: set OLLAMA_ORIGINS to ${location.origin}, then restart Ollama.`);
    }
    if (c.provider === "lmstudio") return new ProviderError("Can't reach LM Studio. Start its server (Developer tab) and turn on CORS in the server settings.");
    return new ProviderError(`Can't reach ${name}. Check your connection${c.provider === "other" ? ", the address, and that it allows requests from web pages" : ""}.`);
  }
  if (status === 413 || ([400, 422, 429].includes(status) && TOO_BIG.test(detail))) return tooBig(c, detail);
  if (status === 401 || status === 403) return new ProviderError(`${name} didn't accept the key.${said}`);
  if ([400, 404, 422].includes(status) && CANT_CHAT.test(detail)) return new ProviderError(`“${c.model}” can't do this job: it needs a model that can chat and use tools. Pick another one.`);
  if (status === 404) return new ProviderError(`${name} doesn't know “${c.model || c.url}”.${said}`);
  if (status === 429) return new ProviderError(`${name} says that's too much for now. Wait a minute, or check your credit there.${said}`);
  if (status >= 500) return new ProviderError(`${name} can't run ${c.model ? `“${c.model}”` : "this"} right now, usually because too many people are using it. Try again in a minute, or pick another model.${said}`);
  return new ProviderError(`${name} couldn't do that.${said}`);
}

/** How long a busy provider asks us to wait, in seconds, if it says so and it's short. */
function waitFor(res: Response, said: string): number | undefined {
  const m = /(?:try again|retry) in (?:(\d+)m)?([\d.]+)(ms|s)/i.exec(said);
  const seconds = m ? Number(m[1] ?? 0) * 60 + Number(m[2]) / (m[3] === "ms" ? 1000 : 1) : Number(res.headers.get("retry-after") ?? NaN);
  return seconds <= 60 ? seconds + 0.5 : undefined;
}

function pause(seconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(Object.assign(new Error("stopped"), { name: "AbortError" }));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, seconds * 1000);
    signal?.addEventListener("abort", stop, { once: true });
  });
}

async function call(c: Connection, path: string, body?: unknown, signal?: AbortSignal): Promise<any> {
  let res: Response;
  try {
    res = await fetch(`${c.url}${path}`, {
      method: body ? "POST" : "GET",
      headers: { ...(c.key ? { authorization: `Bearer ${c.key}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      ...(signal ? { signal } : {}),
      // Never send cookies along, or a key on to wherever a redirect points.
      credentials: "omit",
      redirect: "error",
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw explain(c, undefined);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // Google wraps its errors in a list.
    const err = (Array.isArray(data) ? data[0] : data)?.error;
    const said = typeof err === "string" ? err : String(err?.message ?? "");
    const error = explain(c, res.status, said);
    throw Object.assign(error, { status: res.status, wait: res.status === 429 && !error.tooBig ? waitFor(res, said) : undefined, busy: res.status >= 500 });
  }
  if (!data) throw new ProviderError(`${nameOf(c)} sent something unexpected. Check the address.`);
  return data;
}

async function anthropic(c: Connection) {
  // Loaded only when someone uses it.
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  // The key is the visitor's own and stays in their browser, which is what this option is for.
  return new Anthropic({ apiKey: c.key, authToken: null, baseURL: c.url, dangerouslyAllowBrowser: true });
}

/** Turn the SDK's errors into ours. */
function fromSdk(c: Connection, e: any): never {
  if (e?.name === "AbortError" || e?.constructor?.name === "APIUserAbortError") throw Object.assign(new Error("stopped"), { name: "AbortError" });
  if (e instanceof ProviderError || e?.plain) throw e;
  if (typeof e?.status === "number") throw explain(c, e.status, e.error?.error?.message);
  if (/connection/i.test(e?.constructor?.name ?? "") || /connection/i.test(e?.message ?? "")) throw explain(c, undefined);
  throw e;
}

/** Models for another job: pictures, video, music, speech, live calls, sorting text, or driving a computer. */
const NOT_CHAT =
  /embed|whisper|tts|speech|audio|realtime|transcri|moderation|guard|rerank|image|imagen|banana|dall-e|sora|veo-|lyria|orpheus|aqa|davinci|babbage|gemini-(omni|decision|robotics)|computer-use|deep-research|antigravity|-instruct-\d{4}|(^|[-/])live(-|$)/i;
/** OpenAI's own, which only answer in another format, or only to approved people. */
const NOT_HERE = /^gpt-[\d.]+-(pro|cyber|codex)|^o\d-pro|codex|search-(preview|api)|rosalind/i;
/** Where to start for someone who doesn't know the names: sees pictures, does well, and has a free plan where there is one. */
const GOOD: Record<string, string[]> = {
  openai: ["gpt-6.2-sol", "gpt-5.6-sol"],
  anthropic: ["claude-opus-5-6"],
  google: ["gemini-helium", "gemini-4-hydrogen", "gemini-3.8-flash"],
  groq: ["qwen/qwen3.8-27b"],
};

/** The models to pick from, newest first. Also a quick check that the key and address work. */
export async function listModels(c: Connection): Promise<string[]> {
  if (c.provider === "anthropic") {
    try {
      const page = await (await anthropic(c)).models.list({ limit: 100 });
      return page.data.map((m) => m.id);
    } catch (e) {
      fromSdk(c, e);
    }
  }
  const data = await call(c, "/models");
  const all: any[] = Array.isArray(data?.data) ? data.data : [];
  const usable = all.filter((m) => typeof m?.id === "string" && !NOT_CHAT.test(m.id) && !(c.provider === "openai" && NOT_HERE.test(m.id)) && (!Array.isArray(m.supported_parameters) || m.supported_parameters.includes("tools")));
  return (usable.length ? usable : all.filter((m) => typeof m?.id === "string"))
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
    .map((m) => m.id.replace(/^models\//, ""));
}

/** What to start with, where there's an obvious choice. */
export function suggestModel(c: Connection, models: string[]): string {
  if (models.includes(c.model)) return c.model;
  const good = GOOD[c.provider]?.find((m) => models.includes(m));
  if (good) return good;
  if (c.provider === "anthropic") return models[0] ?? "";
  return models.length === 1 ? models[0]! : "";
}

async function base64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

type Options = NonNullable<Parameters<Sample>[1]>;
type Message = { role: "user" | "assistant"; content: string };

/** Run a tool, and tell the model rather than the person if that goes wrong. */
async function run(tools: Options["tools"], name: string, input: unknown): Promise<{ text: string; failed: boolean }> {
  const tool = tools?.find((t) => t.name === name);
  if (!tool) return { text: `There is no tool called ${name}.`, failed: true };
  try {
    return { text: JSON.stringify(await tool.execute(input)) ?? "", failed: false };
  } catch (e) {
    return { text: String((e as Error)?.message ?? e), failed: true };
  }
}

/** Seconds between tries when a provider is overloaded. */
const BUSY = [2, 6];

const tooLong = () => new ProviderError("That took too many tries, so it stopped. The edits so far are kept.");
const stopIf = (signal?: AbortSignal) => {
  if (signal?.aborted) throw Object.assign(new Error("stopped"), { name: "AbortError" });
};

/** Connect as something the agent can ask, the same way it asks the page's own AI. */
export function connect(c: Connection): Sample {
  const ask = c.provider === "anthropic" ? askAnthropic : askOpenAi;
  const sample = (async (input: string | Message[], o: Options = {}) => ({
    text: await ask(c, typeof input === "string" ? [{ role: "user", content: input }] : input, o),
    truncated: false,
  })) as Sample;
  sample.limits = async () => ({ images: { maxCount: 1 }, brief: !!providerOf(c).brief });
  return sample;
}

/** The chat completions format, which nearly everyone speaks. */
async function askOpenAi(c: Connection, input: Message[], o: Options): Promise<string> {
  const messages: any[] = input.map((m) => ({ ...m }));
  const last = messages.at(-1);
  const text = last.content as string;
  const image = o.images?.[0];
  if (image) last.content = [{ type: "text", text }, { type: "image_url", image_url: { url: `data:${image.type};base64,${await base64(image)}` } }];
  const tools = o.tools?.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema ?? { type: "object", properties: {} } } }));
  let withImage = !!image;
  let waits = 0;
  let retries = 0;

  for (let round = 0; round < MAX_ROUNDS; round++) {
    stopIf(o.signal);
    let data: any;
    try {
      data = await call(c, "/chat/completions", { model: c.model, messages, ...(tools ? { tools } : {}) }, o.signal);
    } catch (e: any) {
      // Free plans allow only so much a minute. Waiting is what the person would do.
      if (e?.wait !== undefined && waits < 4) {
        waits++;
        o.onText?.({ text: `${nameOf(c)} asked for a short break. Going on in ${Math.ceil(e.wait)} seconds…` });
        await pause(e.wait, o.signal);
        round--;
        continue;
      }
      // Usually busy for a moment. Two more tries, a little apart, save the person from doing it.
      if (e?.busy && retries < 2) {
        o.onText?.({ text: `${nameOf(c)} is busy. Trying again…` });
        await pause(BUSY[retries++]!, o.signal);
        round--;
        continue;
      }
      // Many models can't look at pictures, and there's no common way to ask. Go on without it.
      if (!withImage || round > 0 || !(e?.tooBig || [400, 404, 413, 415, 422].includes(e?.status))) throw e;
      withImage = false;
      last.content = `${text}\n\n(The picture couldn't be attached. Work from the scene and the positions above.)`;
      round--;
      continue;
    }
    const message = data.choices?.[0]?.message;
    if (!message) throw new ProviderError(`${nameOf(c)} sent an empty answer. Try again, or pick another model.`);
    const said = typeof message.content === "string" ? message.content.trim() : "";
    if (said) o.onText?.({ text: said });
    const calls: any[] = message.tool_calls ?? [];
    if (!calls.length) return said;
    // Back as it came: some models need the extra fields they sent.
    messages.push(message);
    for (const t of calls) {
      stopIf(o.signal);
      let args: unknown;
      let result: string;
      try {
        args = JSON.parse(t.function?.arguments || "{}");
        result = (await run(o.tools, t.function?.name, args)).text;
      } catch {
        result = "The arguments weren't valid JSON. Send them again.";
      }
      messages.push({ role: "tool", tool_call_id: t.id, content: result });
    }
  }
  throw tooLong();
}

async function askAnthropic(c: Connection, input: Message[], o: Options): Promise<string> {
  type Param = import("@anthropic-ai/sdk").default.MessageParam;
  type Result = import("@anthropic-ai/sdk").default.ToolResultBlockParam;
  const messages: Param[] = input.map((m) => ({ ...m }));
  const image = o.images?.[0];
  if (image) {
    const last = messages.at(-1)!;
    last.content = [
      { type: "image", source: { type: "base64", media_type: image.type as "image/jpeg", data: await base64(image) } },
      { type: "text", text: last.content as string },
    ];
  }
  const tools = o.tools?.map((t) => ({ name: t.name, description: t.description, input_schema: (t.inputSchema ?? { type: "object", properties: {} }) as { type: "object" } }));
  try {
    const client = await anthropic(c);
    for (let round = 0; round < MAX_ROUNDS; round++) {
      stopIf(o.signal);
      const stream = client.messages.stream(
        // Each round repeats the whole conversation, so caching it makes the next ones much cheaper.
        { model: c.model, max_tokens: 32000, cache_control: { type: "ephemeral" }, messages, ...(tools ? { tools } : {}) },
        o.signal ? { signal: o.signal } : {},
      );
      stream.on("text", (_, all) => o.onText?.({ text: all }));
      const reply = await stream.finalMessage();
      const said = reply.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("").trim();
      if (reply.stop_reason === "refusal") throw new ProviderError("Claude declined to do this. Try wording it differently.");
      if (reply.stop_reason === "max_tokens") throw new ProviderError("The answer got too long and was cut off. Ask for less at once.");
      if (reply.stop_reason !== "tool_use") return said;
      messages.push({ role: "assistant", content: reply.content });
      const results: Result[] = [];
      for (const b of reply.content) {
        if (b.type !== "tool_use") continue;
        stopIf(o.signal);
        const r = await run(o.tools, b.name, b.input);
        results.push({ type: "tool_result", tool_use_id: b.id, content: r.text, ...(r.failed ? { is_error: true } : {}) });
      }
      messages.push({ role: "user", content: results });
    }
  } catch (e) {
    fromSdk(c, e);
  }
  throw tooLong();
}

// ---------- remembering ----------

const KEY = "keyform-playground:ai";

/** Kept until the tab closes, or for good if the person asked for that. */
export function saveConnection(c: Connection, remember: boolean) {
  forgetConnection();
  try {
    (remember ? localStorage : sessionStorage).setItem(KEY, JSON.stringify(c));
  } catch {
    /* storage can be unavailable: it still works until the page closes */
  }
}

export function forgetConnection() {
  for (const get of [() => localStorage, () => sessionStorage]) {
    try {
      get().removeItem(KEY);
    } catch {
      /* unavailable */
    }
  }
}

export function savedConnection(): (Connection & { remembered: boolean }) | null {
  for (const [get, remembered] of [[() => sessionStorage, false], [() => localStorage, true]] as const) {
    try {
      const c = JSON.parse(get().getItem(KEY) ?? "null");
      if (c && [c.provider, c.url, c.key, c.model].every((v) => typeof v === "string") && "url" in checkUrl(c.url)) return { ...c, remembered };
    } catch {
      /* unavailable or damaged */
    }
  }
  return null;
}
