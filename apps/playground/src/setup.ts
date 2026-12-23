/** How to use Keyform inside another AI app: the steps, with the exact thing to paste for each app. */

const NPX = "npx -y @keyform/mcp";
const FIRST_TRY = "Use Keyform to make a bouncy green checkmark that draws itself in 600ms.";
const NODE: Step = { html: `Install <a href="https://nodejs.org" target="_blank" rel="noopener">Node.js</a> 22 or newer, if you don't have it.` };

export interface Step {
  /** Written here, never by the visitor. */
  html: string;
  /** Something to copy. */
  snippet?: string;
  /** What the snippet is, for the message after copying it. */
  what?: string;
}

interface App {
  id: string;
  name: string;
  /** It starts servers in a folder of its own, so Keyform has to be told where to work. */
  needsFolder: boolean;
  steps: (config: { json: string; codex: string }) => Step[];
}

const MERGE = `If the file already lists other servers, add only the <code>"keyform"</code> part to them.`;

export const APPS: App[] = [
  {
    id: "claude-code",
    name: "Claude Code",
    needsFolder: false,
    steps: () => [
      { html: "Open a terminal in the folder where your animations should live, and run this:", snippet: `claude mcp add keyform -- ${NPX}`, what: "command" },
      { html: "Start Claude Code in that folder and ask:", snippet: FIRST_TRY, what: "request" },
    ],
  },
  {
    id: "codex",
    name: "Codex",
    needsFolder: true,
    steps: ({ codex }) => [
      { html: "Run this in a terminal:", snippet: codex, what: "command" },
      { html: "Start Codex and ask:", snippet: FIRST_TRY, what: "request" },
    ],
  },
  {
    id: "cursor",
    name: "Cursor",
    needsFolder: true,
    steps: ({ json }) => [
      { html: `Make a file called <code>.cursor/mcp.json</code> in your project folder and paste this in. ${MERGE}`, snippet: json, what: "settings" },
      { html: "Restart Cursor, open the chat and ask:", snippet: FIRST_TRY, what: "request" },
    ],
  },
  {
    id: "claude-desktop",
    name: "Claude Desktop",
    needsFolder: true,
    steps: ({ json }) => [
      { html: `Open Settings, then Developer, then Edit Config. Paste this into <code>claude_desktop_config.json</code>. ${MERGE}`, snippet: json, what: "settings" },
      { html: "Quit Claude completely, open it again and ask:", snippet: FIRST_TRY, what: "request" },
    ],
  },
  {
    id: "antigravity",
    name: "Antigravity",
    needsFolder: true,
    steps: ({ json }) => [
      { html: `Open the … menu above the agent panel, then MCP Servers, Manage MCP Servers, View raw config. Paste this in. ${MERGE}`, snippet: json, what: "settings" },
      { html: "Refresh the server list and ask:", snippet: FIRST_TRY, what: "request" },
    ],
  },
  {
    id: "other",
    name: "Another app",
    needsFolder: true,
    steps: ({ json }) => [
      { html: `Any app that supports MCP works. Find its MCP settings and paste this in. ${MERGE}`, snippet: json, what: "settings" },
      { html: "Restart the app and ask:", snippet: FIRST_TRY, what: "request" },
    ],
  },
];

export const exampleFolder = (windows: boolean) => (windows ? "C:\\Users\\you\\animations" : "/Users/you/animations");

/** What's wrong with a folder someone typed, or null. */
export function folderProblem(folder: string): string | null {
  if (!folder) return "Type the folder for your animations first.";
  if (!/^(\/|[a-z]:[\\/]|\\\\)/i.test(folder)) return "Use the folder's full path, from the very start.";
  return null;
}

/** Drop the quotes that Windows' "Copy as path" puts around a folder. */
export const cleanFolder = (typed: string) => typed.trim().replace(/^"(.*)"$/, "$1");

function shellQuote(text: string, windows: boolean): string {
  if (/^[\w=/\\:.@-]+$/.test(text) && (windows || !text.includes("\\"))) return text;
  return windows ? `"${text.replace(/"/g, "")}"` : `'${text.replace(/'/g, `'\\''`)}'`;
}

export function stepsFor(app: App, folder: string, windows: boolean): Step[] {
  const server = { command: "npx", args: ["-y", "@keyform/mcp"], env: { KEYFORM_ROOT: folder } };
  return [
    NODE,
    ...app.steps({
      json: JSON.stringify({ mcpServers: { keyform: server } }, null, 2),
      codex: `codex mcp add keyform --env ${shellQuote(`KEYFORM_ROOT=${folder}`, windows)} -- ${NPX}`,
    }),
  ];
}

/** `copy` puts text on the clipboard and says so; `say` shows a message. */
export function setUpGuide(opts: { copy: (text: string, what: string) => void; say: (text: string) => void }) {
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const panel = $("panel-ask");
  const view = $("setup");
  const picker = $<HTMLSelectElement>("setupApp");
  const folderInput = $<HTMLInputElement>("setupFolder");
  const windows = /Windows/.test(navigator.userAgent);
  picker.innerHTML = APPS.map((a) => `<option value="${a.id}">${a.name}</option>`).join("");
  folderInput.placeholder = exampleFolder(windows);

  function render() {
    const app = APPS.find((a) => a.id === picker.value)!;
    $("setupFolderField").hidden = !app.needsFolder;
    const folder = cleanFolder(folderInput.value);
    $("setupSteps").replaceChildren(
      ...stepsFor(app, folder || exampleFolder(windows), windows).map((step) => {
        const li = document.createElement("li");
        const text = document.createElement("p");
        text.innerHTML = step.html;
        li.append(text);
        if (step.snippet) {
          const { snippet, what } = step;
          const box = document.createElement("div");
          box.className = "snippet";
          const pre = document.createElement("pre");
          pre.textContent = snippet;
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = `Copy ${what}`;
          button.addEventListener("click", () => {
            // The example folder isn't theirs, so what's copied wouldn't work.
            const problem = app.needsFolder && what !== "request" ? folderProblem(folder) : null;
            if (!problem) return opts.copy(snippet, what!);
            opts.say(problem);
            folderInput.focus();
          });
          box.append(pre, button);
          li.append(box);
        }
        return li;
      }),
    );
  }

  function show(open: boolean) {
    view.hidden = !open;
    panel.classList.toggle("showing-setup", open);
    if (!open) return;
    render();
    view.scrollTop = 0;
    $("setupTitle").focus({ preventScroll: true });
  }

  picker.addEventListener("change", render);
  folderInput.addEventListener("input", render);
  $("setupOpen").addEventListener("click", () => show(true));
  $("setupBack").addEventListener("click", () => {
    show(false);
    if (location.hash === "#setup") history.replaceState(null, "", location.pathname + location.search);
    // With an AI already connected, the form with that button is closed.
    if ($("setupOpen").offsetWidth) $("setupOpen").focus();
  });
  return { open: () => show(true) };
}
