import "./style.css";
import { applyOps, isEmbedded, PRESETS, sceneBounds, shortenImages, validateScene, type Scene, type SceneOp } from "@keyform/core";
import { pictureScene, splitPicture } from "@keyform/image";
import { compileToLottie, toDotLottie } from "@keyform/lottie";
import { importSvg } from "@keyform/svg";
import { EXAMPLES, type Step } from "./examples";
import { askAi, getSample, type Turn } from "./agent";
import { enhanceSelect, menu } from "./dropdown";
import { embedPicture, readPicture } from "./picture";
import { filmstrip } from "./filmstrip";
import { setUpConnect } from "./connect";
import { setUpGuide } from "./setup";
import { MotionPicker } from "./motions";
import { lottiePlayer, Player } from "./player";
import { connect } from "./providers";
import { retime, Timeline } from "./timeline";

// ---------- state ----------

interface State {
  exampleId: string;
  title: string;
  baseLabel: string;
  /** The scene before any steps. */
  base: unknown;
  steps: Step[];
}

const STORAGE_KEY = "keyform-playground:v1";
/** Where saved work goes if this version can't open it, so it isn't lost. */
const UNREADABLE_KEY = "keyform-playground:unreadable";
type Claude = { use?: (name: string) => Promise<any>; hot?: any };
const claude = (window as unknown as { claude?: Claude }).claude;

let state: State;
let scene: Scene;
let selected: string[] = [];
// States are never changed in place, so these can share their parts (pictures are big).
const undoStack: State[] = [];
const redoStack: State[] = [];
const chat: Turn[] = [];

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: unknown) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function compute(s: State): { ok: true; scene: Scene } | { ok: false; message: string } {
  const r = applyOps(s.base, s.steps.flatMap((st) => st.ops));
  if (r.ok) {
    const missing = r.scene.layers.find((l) => l.type === "image" && !isEmbedded(l.src));
    if (!missing) return { ok: true, scene: r.scene };
    return { ok: false, message: `Layer "${missing.id}" names a picture file, which this page can't open. Use Import to add the picture.` };
  }
  // Point at the step that failed, if we can tell.
  const m = /^ops\[(\d+)\]/.exec(r.issues[0]!.path);
  let label = "";
  if (m) {
    let n = Number(m[1]);
    const idx = s.steps.findIndex((st) => (n -= st.ops.length) < 0);
    if (idx >= 0) label = `Step ${idx + 1} (“${s.steps[idx]!.label}”): `;
  }
  const where = (path: string) => path.replace(/^ops\[\d+\]\.?/, "");
  return { ok: false, message: label + r.issues.map((i) => (where(i.path) ? `${where(i.path)}: ${i.message}` : i.message)).join("; ") };
}

/** Make `next` the current state. Returns an error message if the scene would be invalid. */
function commit(next: State, record = true): string | undefined {
  const r = compute(next);
  if (!r.ok) return r.message;
  if (record) {
    undoStack.push(state);
    if (undoStack.length > 100) undoStack.shift();
    redoStack.length = 0;
  }
  state = next;
  scene = r.scene;
  afterChange();
  return undefined;
}

function afterChange() {
  selected = selected.filter((id) => scene.layers.some((l) => l.id === id));
  persist();
  renderSummary();
  renderSteps();
  renderLayers();
  renderJsonIfIdle();
  player.load(scene);
}

let unsaved = false;
function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ state, selected }));
    unsaved = false;
  } catch {
    // Storage can be unavailable or full. The page still works.
    if (!unsaved && JSON.stringify(state).length > 1_000_000) {
      notice("This scene is too big for the browser to remember. Download the scene to keep it.");
    }
    unsaved = true;
  }
}

function exampleState(id: string): State {
  const ex = EXAMPLES.find((e) => e.id === id) ?? EXAMPLES[0]!;
  return { exampleId: ex.id, title: ex.name, baseLabel: ex.baseLabel, base: ex.base(), steps: structuredClone(ex.steps) };
}

// ---------- player and timeline ----------

const player = new Player();
const timeline = new Timeline($("rows"), $("ticks"), {
  select: toggleLayer,
  hover: showOutline,
  seek: (t) => player.seek(t),
  retime(id, by) {
    const layer = scene.layers.find((l) => l.id === id)!;
    const ops = [retime(layer, by)];
    // Moving the same layer again adds to the last move, so one drag after another stays one step.
    const last = state.steps.at(-1);
    const again = last?.moved?.id === id ? last : undefined;
    const total = Math.round(((again?.moved?.by ?? 0) + by) * 1000) / 1000;
    const step: Step = { label: `Move ${id} ${Math.abs(total)}s ${total < 0 ? "earlier" : "later"}`, ops: again ? [...again.ops, ...ops] : ops, moved: { id, by: total } };
    const err = commit({ ...state, steps: [...(again ? state.steps.slice(0, -1) : state.steps), step] });
    if (err) notice(`Couldn't move ${id}: ${err}`);
  },
});

/** Point out where a layer rests in the picture. */
function showOutline(id: string | null) {
  const el = $("outline");
  const layer = id === null ? undefined : scene.layers.find((l) => l.id === id);
  const b = layer && sceneBounds(layer, scene);
  el.hidden = !b;
  if (!b) return;
  const [w, h] = scene.size;
  el.dataset.name = id!;
  el.classList.toggle("below", b.y / h < 0.08);
  Object.assign(el.style, { left: `${(b.x / w) * 100}%`, top: `${(b.y / h) * 100}%`, width: `${(b.width / w) * 100}%`, height: `${(b.height / h) * 100}%` });
}

// ---------- summary, export ----------

function lottieText() {
  return JSON.stringify(compileToLottie(scene));
}

function renderSummary() {
  const kb = (new Blob([lottieText()]).size / 1024).toFixed(1);
  const n = scene.layers.length;
  $("meta").textContent = `${n} layer${n === 1 ? "" : "s"}, ${kb} KB`;
  $("meta").title = `${scene.size[0]}×${scene.size[1]} pixels, ${scene.duration} seconds at ${scene.fps} frames a second. ${kb} KB as Lottie.`;
  $<HTMLButtonElement>("undo").disabled = undoStack.length === 0;
  $<HTMLButtonElement>("redo").disabled = redoStack.length === 0;
  syncExampleSelect();
  $("yours").hidden = !EXAMPLES.some((e) => e.id === state.exampleId);
}

let noticeTimer: number | undefined;
function notice(text: string) {
  const el = $("notice");
  el.textContent = text;
  clearTimeout(noticeTimer);
  // Longer messages stay longer.
  noticeTimer = window.setTimeout(() => (el.textContent = ""), 3500 + text.length * 45);
}
$("notice").addEventListener("click", () => ($("notice").textContent = ""));

const downloadsPromise: Promise<any> = claude?.use ? claude.use("downloads").catch(() => null) : Promise.resolve(null);

function fileBase() {
  return (state.title || "animation").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "animation";
}

async function download(filename: string, data: string | Uint8Array<ArrayBuffer>) {
  const downloads = await downloadsPromise;
  if (downloads) {
    try {
      await downloads.save({ filename, data });
      notice(`Saved ${filename}.`);
    } catch (e: any) {
      if (e?.code === "declined") return;
      if (e?.code === "host_unavailable") notice("This app can't save files. Open the playground in a browser, or use Copy.");
      else notice(`Couldn't save the file${e?.message ? `: ${e.message}` : ""}. Use Copy instead.`);
    }
    return;
  }
  if (claude) {
    notice("Downloads aren't available here. Use Copy instead.");
    return;
  }
  // Outside claude.ai (local dev, self-hosted): a normal download.
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type: typeof data === "string" ? "application/json" : "application/zip" }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function copy(text: string, what: string, otherwise = "Open the JSON tab and copy from there.") {
  try {
    await navigator.clipboard.writeText(text);
    notice(`Copied the ${what}.`);
  } catch {
    notice(`Copying was blocked. ${otherwise}`);
  }
}

menu($<HTMLButtonElement>("exportBtn"), [
  { label: "Download Lottie", hint: "One .json file. Plays on the web, iOS, Android and in design tools.", action: () => download(`${fileBase()}.json`, lottieText()) },
  { label: "Copy Lottie JSON", hint: "To paste into your code or a Lottie editor.", action: () => copy(lottieText(), "Lottie JSON") },
  // claude.ai doesn't allow saving this file type.
  ...(claude ? [] : [{ label: "Download .lottie", hint: "The same animation, zipped smaller.", action: () => download(`${fileBase()}.lottie`, toDotLottie(compileToLottie(scene), { id: fileBase() }) as Uint8Array<ArrayBuffer>) }]),
  { label: "Download the scene", hint: "To carry on with later, here or with Keyform on your computer.", action: () => download(`${fileBase()}.keyform.json`, JSON.stringify(scene, null, 2)) },
]);
$("copyScene").addEventListener("click", () => copy(JSON.stringify(scene, null, 2), "scene JSON"));

// ---------- examples and importing ----------

const exampleSelect = $<HTMLSelectElement>("example");
function syncExampleSelect() {
  const options = EXAMPLES.map((e) => `<option value="${esc(e.id)}">${esc(e.name)}</option>`);
  if (!EXAMPLES.some((e) => e.id === state.exampleId)) {
    options.unshift(`<option value="${esc(state.exampleId)}">${esc(state.title)}</option>`);
  }
  const html = options.join("");
  if (exampleSelect.innerHTML !== html) exampleSelect.innerHTML = html;
  exampleSelect.value = state.exampleId;
}

exampleSelect.addEventListener("change", () => {
  if (exampleSelect.value === state.exampleId) return;
  clearChat();
  commit(exampleState(exampleSelect.value));
  notice("Loaded the example. Undo brings back what you had.");
});

/** Start over with an imported scene. */
function startWith(name: string, label: string, imported: Scene, select: string[] = []) {
  const before = selected;
  selected = select;
  const err = commit({ exampleId: "custom", title: name, baseLabel: label, base: imported, steps: [] });
  if (err) {
    selected = before;
    throw new Error(err);
  }
  clearChat();
}

/** Start a fresh scene from an imported SVG. */
async function loadSvg(svgText: string, name: string, label: string) {
  const fonts = /<text[\s>]/i.test(svgText) ? (await import("./fonts")).fonts : undefined;
  let result = importSvg(svgText, { duration: 2, name, fonts });
  const w = result.scene.size[0];
  // Keep imported scenes at a size that previews and exports sensibly.
  if (w > 640 || w < 160) result = importSvg(svgText, { duration: 2, name, fonts, width: Math.min(640, Math.max(160, w)) });
  startWith(name, label, result.scene);
  const skipped = result.warnings.length ? ` Not imported exactly: ${result.warnings.join("; ")}.` : "";
  const n = result.scene.layers.filter((l) => l.type !== "null").length;
  notice(`Imported ${n} ${n === 1 ? "layer" : "layers"}. Choose Animate everything, or ask AI.${skipped}`);
}

/** Take a picture apart into moving parts. False if it's a photo, which is better kept whole. */
async function loadParts(file: File, name: string): Promise<boolean> {
  const result = splitPicture(await readPicture(file, 1000), { removeBackground: $<HTMLInputElement>("removeBg").checked, margin: $<HTMLInputElement>("margin").checked ? undefined : 0 });
  if (!result || result.parts.length < 2) return false;
  const { scene: parts } = importSvg(result.svg, { duration: 2, name, width: Math.min(640, Math.max(160, result.width)) });
  startWith(name, `Split ${file.name} into ${result.parts.length} parts`, parts);
  animateAll();
  const bg = result.removedBackground ? ` Cut out the ${result.removedBackground} background.` : "";
  notice(`Split your picture into ${result.parts.length} moving parts.${bg} Ask AI to change how they move, or remove the step and add your own.`);
  return true;
}

/** Bring everything in, part by part. Replaces the motion there was: two entrances on top of each other look broken. */
function animateAll() {
  const before = state.steps.length;
  const err = commit({ ...state, steps: [{ label: "Animate everything", ops: [{ op: "assemble", start: 0 }] }] });
  $("presetError").textContent = err ?? "";
  if (err) return;
  player.load(scene, true);
  if (before) notice("Started over. Undo brings back the motion you had.");
}
$("animateAll").addEventListener("click", animateAll);

const svgInput = $<HTMLInputElement>("svgfile");
const imageInput = $<HTMLInputElement>("imagefile");
const pictureOptions = document.createElement("div");
pictureOptions.innerHTML = `
  <label class="dd-check"><input type="checkbox" id="margin" checked> Leave space around pictures, so motion isn't cut off</label>
  <label class="dd-check"><input type="checkbox" id="removeBg"> Cut out a plain background from pictures</label>`;

menu(
  $<HTMLButtonElement>("importBtn"),
  [
    { label: "Photo or picture", hint: "PNG, JPG… Logos and drawings are split into moving parts. Photos stay whole.", action: () => pickImage(false) },
    { label: "Picture in one piece", hint: "Never split it: the whole picture moves together.", action: () => pickImage(true) },
    { label: "SVG file", hint: "From your files. Every shape stays sharp and editable.", action: () => svgInput.click() },
  ],
  pictureOptions,
);

$("chooseFile").addEventListener("click", () => pickImage(false));

let keepWhole = false;
function pickImage(whole: boolean) {
  keepWhole = whole;
  imageInput.click();
}

/** Import whatever was picked: the file decides what it is, not the menu item. */
async function importFile(file: File, whole = false) {
  const name = file.name.replace(/\.[a-z0-9]+$/i, "") || "picture";
  try {
    if (file.type === "image/svg+xml" || /\.svg$/i.test(file.name) || (!file.type.startsWith("image/") && (await looksLikeSvg(file)))) {
      await loadSvg(await file.text(), name, `Imported ${file.name}`);
    } else {
      notice(whole ? "Importing your picture…" : "Looking for the parts of your picture…");
      await paint();
      if (!whole && (await loadParts(file, name))) return;
      const wantsCut = $<HTMLInputElement>("removeBg").checked;
      const picture = await embedPicture(file, wantsCut);
      startWith(name, `Imported ${file.name}`, pictureScene({ ...picture, margin: $<HTMLInputElement>("margin").checked ? undefined : 0, duration: 2, name }), ["picture"]);
      const bg = picture.removedBackground
        ? ` Cut out the ${picture.removedBackground} background.`
        : wantsCut
          ? " Its background isn't one plain color, so it was left in."
          : "";
      notice(`Imported your picture in one piece.${bg} Pick a motion to add, or ask AI.`);
    }
  } catch (err) {
    notice(`Couldn't import that file: ${(err as Error).message}`);
  }
}

async function looksLikeSvg(file: File) {
  return /<svg[\s>]/i.test(await file.slice(0, 4096).text());
}

/** Let the browser show the notice before a slow job. */
function paint() {
  return new Promise((resolve) => setTimeout(resolve, 30));
}

for (const input of [svgInput, imageInput]) {
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    input.value = "";
    if (file) void importFile(file, input === imageInput && keepWhole);
  });
}

// Dropping a file anywhere on the page imports it too.
const hasFile = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
document.addEventListener("dragover", (e) => {
  if (!hasFile(e)) return;
  e.preventDefault();
  $("drop").hidden = false;
});
document.addEventListener("dragleave", (e) => {
  if (!e.relatedTarget) $("drop").hidden = true;
});
document.addEventListener("drop", (e) => {
  $("drop").hidden = true;
  const file = e.dataTransfer?.files[0];
  if (!file) return;
  e.preventDefault();
  void importFile(file);
});
// So does pasting a copied picture.
document.addEventListener("paste", (e) => {
  const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
  if (!file) return;
  e.preventDefault();
  void importFile(file);
});

// ---------- steps ----------

function renderSteps() {
  const items = [`<li class="base"><span>${esc(state.baseLabel)}</span></li>`];
  state.steps.forEach((st, i) => {
    items.push(`<li><span>${esc(st.label)}</span><button type="button" class="icon" data-remove="${i}" aria-label="Remove step ${i + 1}" title="Remove"><svg><use href="#i-close"/></svg></button></li>`);
  });
  $("steps").innerHTML = items.join("");
  $("animateAll").textContent = state.steps.length ? "Start over: animate everything" : "Animate everything";
}

$("steps").addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-remove]");
  if (!btn) return;
  const i = Number(btn.dataset.remove);
  const err = commit({ ...state, steps: state.steps.filter((_, j) => j !== i) });
  if (err) notice(`Can't remove that step: a later one depends on it. ${err}`);
});

function undo() {
  const prev = undoStack.pop();
  if (!prev) return;
  redoStack.push(state);
  commit(prev, false);
}
function redo() {
  const next = redoStack.pop();
  if (!next) return;
  undoStack.push(state);
  commit(next, false);
}
$("undo").addEventListener("click", undo);
$("redo").addEventListener("click", redo);
document.addEventListener("keydown", (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z") return;
  if (/INPUT|TEXTAREA/.test((e.target as HTMLElement).tagName)) return;
  e.preventDefault();
  if (e.shiftKey) redo();
  else undo();
});

// ---------- preset form ----------

const motions = new MotionPicker($("motions"), lottiePlayer, syncPresetForm);

function syncPresetForm() {
  const p = motions.value;
  $("presetAbout").textContent = PRESETS[p].about;
  $<HTMLInputElement>("duration").placeholder = `${PRESETS[p].duration}`;
  for (const label of $("extraOptions").querySelectorAll<HTMLElement>("label[data-for]")) {
    label.hidden = !label.dataset.for!.split(" ").includes(p);
  }
}

/** Everything that lists the layers. */
function renderLayers() {
  timeline.render(scene, selected);
  $("layerChips").innerHTML = scene.layers
    .map((l) => {
      const n = selected.indexOf(l.id);
      const on = n >= 0;
      return `<button type="button" data-layer="${esc(l.id)}" aria-pressed="${on}" title="${esc({ null: "Group", shape: "Shape", image: "Picture" }[l.type])}${l.parent ? ` in ${esc(l.parent)}` : ""}">${on ? `<b>${n + 1}</b>` : ""}${esc(l.id)}</button>`;
    })
    .join("");
  $("staggerField").hidden = selected.length < 2;
  $("pickAll").textContent = selected.length === scene.layers.length ? "None" : "All";
}

function toggleLayer(id: string) {
  select(selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]);
}
function select(ids: string[]) {
  const focused = document.activeElement?.closest<HTMLElement>("#rows, #layerChips");
  const id = (document.activeElement as HTMLElement | null)?.dataset.layer;
  selected = ids;
  persist();
  renderLayers();
  // The list was drawn again: keep the keyboard where it was.
  if (focused && id) focused.querySelector<HTMLElement>(`[data-layer="${CSS.escape(id)}"]`)?.focus();
}
$("pickAll").addEventListener("click", () => select(selected.length === scene.layers.length ? [] : scene.layers.map((l) => l.id)));
$("layerChips").addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-layer]");
  if (btn) toggleLayer(btn.dataset.layer!);
});

/** Why a motion can't be added, for someone who picked it from the list. */
function plainly(message: string): string {
  const text = message.replace(/^Step \d+ \(“.*?”\): /, "");
  const none = /needs a shape layer with a stroke; "([^"]+)"/.exec(text);
  if (none) return `This draws an outline, and ${none[1]} doesn't have one. Pick a layer that is a line, or another motion.`;
  const turns = /^"([^"]+)" already animates scale or rotation/.exec(text);
  if (turns) return `${turns[1]} already grows or turns around another point, so this doesn't fit on top. Remove that step first, or pick another motion.`;
  return text;
}

$("presetForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const err = $("presetError");
  if (!selected.length) {
    err.textContent = "Choose at least one layer first.";
    return;
  }
  const num = (id: string) => {
    const v = $<HTMLInputElement>(id).value.trim();
    return v === "" ? undefined : Number(v);
  };
  const preset = motions.value;
  const show = (id: string) => !$(id).closest("label")!.hidden;
  const op: Record<string, unknown> = {
    op: "apply_preset",
    preset,
    layers: selected.length === 1 ? selected[0] : [...selected],
    start: num("start") ?? 0,
    stagger: selected.length > 1 ? (num("stagger") ?? 0) : 0,
  };
  const duration = num("duration");
  if (duration !== undefined) op.duration = duration;
  if (show("direction")) op.direction = $<HTMLSelectElement>("direction").value;
  if (show("distance") && num("distance") !== undefined) op.distance = num("distance");
  if (show("turns") && num("turns") !== undefined) op.turns = num("turns");
  if (show("amount") && num("amount") !== undefined) op.amount = num("amount");
  if (show("count") && num("count") !== undefined) op.count = num("count");
  const label = `${preset} ${selected.join(", ")}${op.start ? ` at ${op.start}s` : ""}`;
  const add = (ops: SceneOp[]) => commit({ ...state, steps: [...state.steps, { label, ops }] });
  let message = add([op as SceneOp]);
  // A motion that runs past the end makes the scene longer. The message is about one layer, so later ones can need more.
  for (let i = 0; message && i < selected.length; i++) {
    const end = /would animate until ([\d.]+)s/.exec(message);
    if (!end) break;
    message = add([{ op: "update_scene", set: { duration: Number(end[1]) } }, op as SceneOp]);
  }
  err.textContent = message ? plainly(message) : "";
  if (!message) player.load(scene, true);
});

// ---------- tabs ----------

const tabs = ["ask", "timeline", "animate", "json"];
/** On wide screens the timeline is always there, so it isn't a tab. */
const narrow = matchMedia("(max-width: 860px)");
const shownTabs = () => (narrow.matches ? tabs : tabs.filter((t) => t !== "timeline"));
let currentTab = "animate";
/** Someone picked a tab, so don't switch it for them. */
let touched = false;
function showTab(name: string) {
  currentTab = name;
  $("app").dataset.tab = name;
  for (const t of tabs) {
    $(`tab-${t}`).setAttribute("aria-selected", String(t === name));
    $(`tab-${t}`).tabIndex = t === name ? 0 : -1;
    if (t !== "timeline") $(`panel-${t}`).hidden = t !== name;
  }
  placePill(true);
  if (name === "json") renderJson();
}

/** Put the pill behind the chosen tab: gliding when it's a choice, at once when the layout changed. */
function placePill(glide: boolean) {
  const pill = $("tabPill");
  const tab = $(`tab-${currentTab}`);
  if (!tab.offsetWidth) return;
  pill.classList.toggle("glides", glide && pill.offsetWidth > 0);
  pill.style.width = `${tab.offsetWidth}px`;
  pill.style.height = `${tab.offsetHeight}px`;
  pill.style.transform = `translate(${tab.offsetLeft}px, ${tab.offsetTop}px)`;
}
const tabSizes = new ResizeObserver(() => placePill(false));
tabs.forEach((t) => tabSizes.observe($(`tab-${t}`)));
narrow.addEventListener("change", () => !narrow.matches && currentTab === "timeline" && showTab("animate"));
tabs.forEach((t) => {
  $(`tab-${t}`).addEventListener("click", () => {
    touched = true;
    showTab(t);
  });
  $(`tab-${t}`).addEventListener("keydown", (e) => {
    const all = shownTabs();
    const i = all.indexOf(t);
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = all[(to + all.length) % all.length]!;
    showTab(next);
    $(`tab-${next}`).focus();
  });
});

// ---------- JSON ----------

const jsonEl = $<HTMLTextAreaElement>("json");
let jsonDirty = false;
/** The scene the text in the editor started from. */
let jsonScene: Scene | undefined;
/** Puts back the pictures the editor shows only the names of. */
let restoreImages = <T>(edited: T): T => edited;

/** Show the current scene, but keep unapplied edits as long as they're based on it. */
function renderJson() {
  if (jsonDirty && jsonScene === scene) return;
  if (jsonDirty) notice("The scene changed, so your unapplied JSON edits were replaced.");
  const short = shortenImages(scene);
  restoreImages = short.restore;
  jsonEl.value = JSON.stringify(short.scene, null, 2);
  jsonDirty = false;
  jsonScene = scene;
  showIssues([]);
}
function renderJsonIfIdle() {
  if (!$("panel-json").hidden) renderJson();
}

let jsonTimer: number | undefined;
jsonEl.addEventListener("input", () => {
  jsonDirty = true;
  clearTimeout(jsonTimer);
  jsonTimer = window.setTimeout(checkJson, 300);
});

interface Issue {
  text: string;
  /** Where in the text it is, if we can tell. */
  at?: number;
}

function showIssues(issues: Issue[]) {
  $("jsonIssues").innerHTML = issues.map((i) => `<li>${i.at === undefined ? esc(i.text) : `<button type="button" data-at="${i.at}">${esc(i.text)}</button>`}</li>`).join("");
  jsonEl.setAttribute("aria-invalid", String(issues.length > 0));
  $("jsonState").textContent = issues.length ? "" : jsonDirty ? "Looks right. Apply it to see it (Ctrl+Enter)." : "The whole scene, as text. Edit it, then apply.";
  $<HTMLButtonElement>("applyJson").disabled = issues.length > 0 || !jsonDirty;
}

/** Where a syntax error is. Browsers say it in different ways, or not at all. */
function errorAt(message: string, text: string): number | undefined {
  const position = /position (\d+)/.exec(message);
  if (position) return Number(position[1]);
  const line = /line (\d+) column (\d+)/.exec(message);
  if (line) return text.split("\n").slice(0, Number(line[1]) - 1).join("\n").length + Number(line[2]);
  return /end of|unterminated/i.test(message) ? text.length : undefined;
}

function checkJson(): unknown {
  const text = jsonEl.value;
  let parsed: unknown;
  try {
    parsed = restoreImages(JSON.parse(text));
  } catch (e) {
    const { message } = e as Error;
    const at = errorAt(message, text);
    const line = at === undefined ? "" : `Line ${text.slice(0, at).split("\n").length}: `;
    showIssues([{ text: `${line}${message.replace(/ in JSON at position.*| at position.*/, "")}`, at }]);
    return undefined;
  }
  const r = validateScene(parsed);
  showIssues(r.ok ? [] : r.issues.map((i) => ({ text: i.path ? `${i.path}: ${i.message}` : i.message })));
  return r.ok ? parsed : undefined;
}

$("jsonIssues").addEventListener("click", (e) => {
  const at = Number((e.target as HTMLElement).closest<HTMLElement>("[data-at]")?.dataset.at ?? NaN);
  if (Number.isNaN(at)) return;
  jsonEl.focus();
  jsonEl.setSelectionRange(at, at);
  // Browsers don't scroll to the cursor by themselves here.
  const line = jsonEl.value.slice(0, at).split("\n").length;
  jsonEl.scrollTop = line * parseFloat(getComputedStyle(jsonEl).lineHeight) - jsonEl.clientHeight / 2;
});

function applyJson() {
  clearTimeout(jsonTimer);
  const parsed = checkJson();
  if (parsed === undefined || !jsonDirty) return;
  jsonDirty = false;
  const err = commit({ ...state, base: parsed, steps: [], baseLabel: "Edited as JSON" });
  if (err) {
    jsonDirty = true;
    showIssues([{ text: err }]);
  } else notice("Applied. Undo brings back what you had.");
}
$("applyJson").addEventListener("click", applyJson);
jsonEl.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey)) return;
  e.preventDefault();
  applyJson();
});
$("formatJson").addEventListener("click", () => {
  try {
    const tidy = JSON.stringify(JSON.parse(jsonEl.value), null, 2);
    if (tidy === jsonEl.value) return;
    jsonEl.value = tidy;
    jsonDirty = true;
  } catch {
    /* checkJson says what's wrong */
  }
  checkJson();
});

// ---------- Ask AI ----------

const askForm = $<HTMLFormElement>("askForm");
const promptEl = $<HTMLTextAreaElement>("prompt");
const sendBtn = $<HTMLButtonElement>("askSend");
const askStatus = $("askStatus");
const chatEl = $("chat");
let sampleFn: Awaited<ReturnType<typeof getSample>> = null;
let running: AbortController | null = null;

const SUGGESTIONS = ["Animate this like a brand intro", "Make it bouncier", "Keep it gently floating at the end", "Fade everything out at the end"];
$("suggest").innerHTML = SUGGESTIONS.map((s) => `<button type="button">${esc(s)}</button>`).join("");
$("suggest").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest("button");
  if (b) void ask(b.textContent ?? "");
});

function syncComposer() {
  const busy = !!running;
  sendBtn.classList.toggle("busy", busy);
  sendBtn.disabled = !busy && (!sampleFn || !promptEl.value.trim());
  sendBtn.setAttribute("aria-label", busy ? "Stop" : "Send");
  sendBtn.title = busy ? "Stop" : "Send (Enter)";
  for (const b of $("suggest").querySelectorAll("button")) b.disabled = busy || !sampleFn;
  // Grow with the text.
  promptEl.style.height = "";
  if (promptEl.scrollHeight > promptEl.clientHeight) promptEl.style.height = `${promptEl.scrollHeight}px`;
}
promptEl.addEventListener("input", syncComposer);
promptEl.addEventListener("keydown", (e) => {
  // Enter sends. Shift+Enter makes a new line, and so does Enter while picking a word in an input method.
  if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  if (!running) askForm.requestSubmit();
});
document.querySelector(".composer")!.addEventListener("click", (e) => {
  if (e.target === e.currentTarget) promptEl.focus();
});

syncComposer();
askStatus.textContent = "Connecting…";
getSample().then((s) => {
  askStatus.textContent = "";
  sampleFn = s;
  // Inside claude.ai the page has its own AI, and isn't allowed to reach any other.
  if (s) {
    if (!touched) showTab("ask");
  } else if (claude) {
    askForm.hidden = true;
    $("hello").innerHTML = `<h2>There's no AI on this page</h2><p>You can still add motions yourself. To use your own AI, open the <a href="https://adonishdi99-ops.github.io/keyform/" target="_blank" rel="noopener">public playground</a>.</p>`;
  } else {
    setUpConnect($("chat"), askForm, (connection) => {
      sampleFn = connection ? connect(connection) : null;
      syncComposer();
    });
  }
  syncComposer();
});

function clearChat() {
  chat.length = 0;
  chatEl.replaceChildren($("hello"));
  $("hello").hidden = false;
}

function bubble(cls: string, text: string) {
  $("hello").hidden = true;
  const el = document.createElement("div");
  el.className = `msg ${cls}`;
  el.textContent = text;
  chatEl.appendChild(el);
  chatEl.scrollTop = chatEl.scrollHeight;
  return el;
}

askForm.addEventListener("submit", (e) => {
  e.preventDefault();
  if (running) running.abort();
  else void ask(promptEl.value, true);
});

const THINKING = '<span class="thinking" role="img" aria-label="Working on it"><i></i><i></i><i></i></span>';

async function ask(text: string, typed = false) {
  const request = text.trim();
  if (!request || !sampleFn || running) return;
  if (typed) promptEl.value = "";
  bubble("user", request);
  const reply = bubble("reply", "");
  reply.innerHTML = THINKING;
  running = new AbortController();
  syncComposer();
  let step: Step | null = null;

  try {
    const text = await askAi(
      sampleFn,
      request,
      chat,
      {
        scene: () => scene,
        look: (partsOnly) => (lottiePlayer ? filmstrip(lottiePlayer, scene, partsOnly) : Promise.resolve(null)),
        onText: (t) => {
          if (t) reply.textContent = t;
          chatEl.scrollTop = chatEl.scrollHeight;
        },
        onEdit: (ops, next) => {
          // Start a new step if there's none yet, or if undo or "Remove" took it away meanwhile.
          if (!step || !state.steps.includes(step)) {
            undoStack.push(state);
            redoStack.length = 0;
            step = { label: request.length > 48 ? `${request.slice(0, 47)}…` : request, ops: [] };
            state = { ...state, steps: [...state.steps, step] };
          }
          const grown: Step = { ...step, ops: [...step.ops, ...ops] };
          state = { ...state, steps: state.steps.map((s) => (s === step ? grown : s)) };
          step = grown;
          scene = next;
          afterChange();
        },
      },
      running.signal,
    );
    reply.textContent = text || (step ? "Done." : "I didn't change anything.");
    chat.push({ role: "user", content: request }, { role: "assistant", content: reply.textContent });
  } catch (err: any) {
    const stopped = err?.name === "AbortError" || running?.signal.aborted;
    reply.classList.toggle("error", !stopped);
    if (stopped) reply.textContent = step ? "Stopped. Edits so far are kept." : "Stopped.";
    else if (err?.plain) reply.textContent = `${err.message}${step ? " Edits so far are kept." : ""}`;
    else if (err?.code === "rate_limited") reply.textContent = "The AI is busy right now. Try again in a minute.";
    else if (err?.code === "not_granted") {
      reply.textContent = "Asking AI isn't enabled for this page.";
      sampleFn = null;
    } else reply.textContent = `Something went wrong: ${err?.message ?? err}`;
  } finally {
    running = null;
    syncComposer();
    if (step) offerUndo(step);
  }
}

/** Taking back what the AI just did, right under what it said. */
function offerUndo(step: Step) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "link msg-undo";
  b.textContent = "Take this back";
  b.addEventListener("click", () => {
    const err = state.steps.includes(step) ? commit({ ...state, steps: state.steps.filter((s) => s !== step) }) : undefined;
    if (err) notice(`Can't take that back on its own: a later step builds on it. Use Undo instead.`);
    else b.remove();
  });
  chatEl.append(b);
  chatEl.scrollTop = chatEl.scrollHeight;
}

// ---------- boot ----------

/** Whether saved state still opens. It can be damaged, or from an older version. */
function usable(s: State): boolean {
  try {
    return compute(s).ok;
  } catch {
    return false;
  }
}

function start(data: { state?: State; selected?: string[] } = {}) {
  let saved = data;
  if (!saved.state) {
    try {
      saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    } catch {
      saved = {};
    }
  }
  let initial = exampleState("logo");
  if (saved?.state) {
    if (usable(saved.state)) initial = saved.state;
    else {
      saved = {};
      try {
        localStorage.setItem(UNREADABLE_KEY, localStorage.getItem(STORAGE_KEY) ?? "");
      } catch {
        /* storage can be unavailable */
      }
      notice("Your last scene couldn't be opened, so here's an example.");
    }
  }
  state = initial;
  scene = (compute(initial) as { ok: true; scene: Scene }).scene;
  selected = Array.isArray(saved?.selected) ? saved.selected : [];
  syncPresetForm();
  afterChange();
}

const guide = setUpGuide({ copy: (text, what) => copy(text, what, "Select the text and copy it yourself."), say: notice });
for (const sel of document.querySelectorAll("select")) enhanceSelect(sel);
showTab("animate");
// A link straight to the setup steps, for the README and posts.
const followHash = () => {
  if (location.hash !== "#setup") return;
  touched = true;
  showTab("ask");
  guide.open();
};
window.addEventListener("hashchange", followHash);
followHash();

claude?.hot?.snapshot?.(() => ({ state, selected }));
if (claude?.hot?.ready) claude.hot.ready(start);
else start(claude?.hot?.data ?? {});
