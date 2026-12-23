import { combobox } from "./dropdown";
import { checkUrl, forgetConnection, listModels, PROVIDERS, saveConnection, savedConnection, suggestModel, type Connection } from "./providers";

/** The form where someone connects their own AI, in place of the chat until they have. */

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export function setUpConnect(chat: HTMLElement, composer: HTMLElement, onChange: (c: Connection | null) => void) {
  const form = $<HTMLFormElement>("connect");
  const provider = $<HTMLSelectElement>("aiProvider");
  const url = $<HTMLInputElement>("aiUrl");
  const key = $<HTMLInputElement>("aiKey");
  const model = $<HTMLInputElement>("aiModel");
  const remember = $<HTMLInputElement>("aiRemember");
  const submit = $<HTMLButtonElement>("aiConnect");
  const error = $("aiError");
  const models = combobox(model, "Show the models");
  // Dots, but not a password field: browsers offer to save those as a password for this site.
  if (!CSS.supports("-webkit-text-security", "disc")) key.type = "password";
  let current: Connection | null = null;
  /** What the model list was loaded for. Changing the key or address means asking again. */
  let checked = "";
  let busy = 0;

  provider.innerHTML = PROVIDERS.map((p) => `<option value="${p.id}">${p.name}</option>`).join("");
  const chosen = () => PROVIDERS.find((p) => p.id === provider.value)!;
  const fingerprint = () => [provider.value, url.value, key.value].join("\n");

  function sync() {
    const p = chosen();
    const ready = checked !== "" && checked === fingerprint();
    $("aiUrlField").hidden = !!p.url && !p.local;
    $("aiKeyFields").hidden = !!p.local;
    $("aiRememberField").hidden = !!p.local;
    $("aiKeyLabel").textContent = p.id === "other" ? "API key, if it needs one" : "API key";
    const link = $<HTMLAnchorElement>("aiKeyLink");
    link.hidden = !p.keys;
    link.href = p.keys ?? "";
    link.textContent = `Get a key from ${p.name.replace(/ \(.*/, "")}`;
    $("aiModelFields").hidden = !ready;
    submit.disabled = busy > 0;
    submit.textContent = busy > 0 ? "Checking…" : ready ? "Start" : "Connect";
    $("aiForget").hidden = !current;
    $("aiCancel").hidden = !current;
    $("aiPrivacy").textContent = p.local
      ? "Everything stays on this computer. Pick a model that can use tools."
      : `Your key, your messages and your picture go straight from this browser to ${p.id === "other" ? "that address" : p.name.replace(/ \(.*/, "")}, never to Keyform. What you use is billed there.`;
  }

  function open(isOpen: boolean) {
    form.hidden = !isOpen;
    chat.hidden = isOpen;
    composer.hidden = isOpen;
    error.textContent = "";
    if (isOpen && current) {
      provider.value = current.provider;
      url.value = current.url;
      key.value = current.key;
      model.value = current.model;
    }
    checked = "";
    sync();
  }

  function use(c: Connection | null) {
    current = c;
    const line = $("askModel");
    line.hidden = !c;
    line.firstElementChild!.textContent = c ? `Using ${c.model}` : "";
    onChange(c);
    open(!c);
  }

  provider.addEventListener("change", () => {
    url.value = chosen().url;
    // A key belongs to one provider: never offer it to the next.
    key.value = "";
    model.value = "";
    error.textContent = "";
    sync();
  });
  for (const input of [url, key]) input.addEventListener("input", sync);

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    error.textContent = "";
    const p = chosen();
    const address = checkUrl(url.value);
    if ("problem" in address) {
      error.textContent = address.problem;
      return;
    }
    const c: Connection = { provider: p.id, url: address.url, key: p.local ? "" : key.value.trim(), model: model.value.trim() };
    if (!c.key && p.keys) {
      error.textContent = "Paste your API key first.";
      key.focus();
      return;
    }
    if (checked === fingerprint()) {
      if (!c.model) {
        error.textContent = "Pick a model first.";
        model.focus();
        return;
      }
      saveConnection(c, remember.checked || !!p.local);
      use(c);
      $("prompt").focus();
      return;
    }
    const asked = fingerprint();
    busy++;
    sync();
    let found: string[] = [];
    try {
      found = await listModels(c);
    } catch (err: any) {
      // Not every server can list its models. Then the name has to be typed.
      if (p.id === "other" && err?.status === 404) found = [];
      else error.textContent = err?.message ?? String(err);
    } finally {
      busy--;
    }
    // They may have changed something meanwhile.
    if (!error.textContent && asked === fingerprint()) {
      checked = asked;
      models.set(found);
      model.value = suggestModel(c, found);
      $("aiModelHint").textContent = found.length
        ? `${found.length === 1 ? "One model" : `${found.length} models`} to pick from. One that can see pictures works best.`
        : p.local
          ? "No models found. Download one first, then connect again."
          : "Type the model's name as its docs give it.";
    }
    sync();
    if (checked === asked) model.focus();
  });

  $("aiChange").addEventListener("click", () => open(true));
  $("aiCancel").addEventListener("click", () => open(false));
  $("aiForget").addEventListener("click", () => {
    forgetConnection();
    key.value = "";
    model.value = "";
    remember.checked = false;
    use(null);
  });

  const saved = savedConnection();
  url.value = chosen().url;
  if (saved) {
    const { remembered, ...c } = saved;
    remember.checked = remembered;
    use(c);
  } else use(null);
}
