/**
 * Dropdowns that open as a menu right under their button, instead of the
 * phone's system picker. `enhanceSelect` upgrades a native <select> in place:
 * the select stays the source of truth (value, options, change events), so
 * existing code keeps working.
 */

const CHEVRON =
  '<svg class="dd-chevron" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

let openPopup: { close: () => void } | null = null;
let uid = 0;

document.addEventListener("pointerdown", (e) => {
  if (openPopup && !(e.target as HTMLElement).closest(".dd-open")) openPopup.close();
});
window.addEventListener("resize", () => openPopup?.close());

/** Show `list` under `button`, flipping up or aligning right when there isn't room, and never taller than fits. */
function place(wrap: HTMLElement, list: HTMLElement) {
  list.style.left = "0";
  list.style.right = "auto";
  list.style.top = "calc(100% + 6px)";
  list.style.bottom = "auto";
  list.style.maxHeight = "";
  const r = list.getBoundingClientRect();
  const w = wrap.getBoundingClientRect();
  if (r.right > window.innerWidth - 8) {
    list.style.left = "auto";
    list.style.right = "0";
  }
  // A panel that scrolls cuts off what sticks out of it.
  const panel = wrap.closest(".scroll")?.getBoundingClientRect();
  const below = Math.min(window.innerHeight, panel?.bottom ?? Infinity) - w.bottom - 14;
  const above = w.top - Math.max(0, panel?.top ?? 0) - 14;
  const up = r.height > below && above > below;
  if (up) {
    list.style.top = "auto";
    list.style.bottom = "calc(100% + 6px)";
  }
  const room = up ? above : below;
  if (r.height > room) list.style.maxHeight = `${Math.max(120, room)}px`;
}

interface Popup {
  open: () => void;
  close: (focusButton?: boolean) => void;
  isOpen: () => boolean;
}

function popup(wrap: HTMLElement, button: HTMLButtonElement, list: HTMLElement, items: () => HTMLElement[], initial: () => number): Popup {
  let active = -1;
  const setActive = (i: number) => {
    const all = items();
    if (!all.length) return;
    active = (i + all.length) % all.length;
    all.forEach((el, j) => el.classList.toggle("active", j === active));
    const el = all[active]!;
    if (el.id) button.setAttribute("aria-activedescendant", el.id);
    el.scrollIntoView({ block: "nearest" });
  };
  const api: Popup = {
    open() {
      if (openPopup && openPopup !== api) openPopup.close();
      list.hidden = false;
      wrap.classList.add("dd-open");
      button.setAttribute("aria-expanded", "true");
      place(wrap, list);
      setActive(Math.max(0, initial()));
      openPopup = api;
    },
    close(focusButton = false) {
      list.hidden = true;
      wrap.classList.remove("dd-open");
      button.setAttribute("aria-expanded", "false");
      button.removeAttribute("aria-activedescendant");
      if (openPopup === api) openPopup = null;
      if (focusButton) button.focus();
    },
    isOpen: () => !list.hidden,
  };
  button.addEventListener("click", () => (api.isOpen() ? api.close() : api.open()));
  button.addEventListener("keydown", (e) => {
    const k = e.key;
    if (!api.isOpen()) {
      if (k === "ArrowDown" || k === "ArrowUp") {
        e.preventDefault();
        api.open();
      }
      return;
    }
    if (k === "ArrowDown") setActive(active + 1);
    else if (k === "ArrowUp") setActive(active - 1);
    else if (k === "Home") setActive(0);
    else if (k === "End") setActive(items().length - 1);
    else if (k === "Enter" || k === " ") items()[active]?.click();
    else if (k === "Escape") api.close(true);
    else if (k === "Tab") {
      // A menu can end in a control (a checkbox): let Tab move into it.
      if (e.shiftKey || !list.querySelector("input")) api.close();
      return;
    } else return;
    e.preventDefault();
  });
  list.addEventListener("keydown", (e) => {
    if (e.key === "Escape") api.close(true);
  });
  wrap.addEventListener("focusout", (e) => {
    const to = e.relatedTarget as Node | null;
    if (to && api.isOpen() && !wrap.contains(to)) api.close();
  });
  return api;
}

/** Replace a native <select>'s picker with a menu under its button. */
export function enhanceSelect(select: HTMLSelectElement): void {
  if (select.dataset.enhanced) return;
  select.dataset.enhanced = "1";
  const id = `dd${++uid}`;
  const wrap = document.createElement("div");
  wrap.className = `dd ${select.className}`;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "dd-btn";
  button.setAttribute("aria-haspopup", "listbox");
  button.setAttribute("aria-expanded", "false");
  button.setAttribute("aria-controls", `${id}-list`);
  const label = select.closest("label") ?? (select.id ? document.querySelector<HTMLLabelElement>(`label[for="${select.id}"]`) : null);
  const name = label?.textContent?.trim() ?? select.getAttribute("aria-label") ?? "";
  const valueEl = document.createElement("span");
  valueEl.className = "dd-value";
  button.append(valueEl);
  button.insertAdjacentHTML("beforeend", CHEVRON);
  const list = document.createElement("ul");
  list.className = "dd-list";
  list.id = `${id}-list`;
  list.setAttribute("role", "listbox");
  list.hidden = true;
  wrap.append(button, list);
  select.after(wrap);
  select.hidden = true;
  select.tabIndex = -1;
  // Clicking the label text opens the menu instead of focusing the hidden select.
  if (label && label.contains(wrap)) label.addEventListener("click", (e) => e.target === label && (e.preventDefault(), button.click()));

  const options = () => [...list.querySelectorAll<HTMLElement>("[role=option]")];
  const ui = popup(wrap, button, list, options, () => select.selectedIndex);

  const sync = () => {
    const opts = [...select.options];
    list.replaceChildren(
      ...opts.map((o, i) => {
        const li = document.createElement("li");
        li.id = `${id}-o${i}`;
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", String(o.selected));
        li.textContent = o.textContent;
        li.addEventListener("click", () => {
          if (select.selectedIndex !== i) {
            select.selectedIndex = i;
            select.dispatchEvent(new Event("change", { bubbles: true }));
          }
          sync();
          ui.close(true);
        });
        return li;
      }),
    );
    const current = select.selectedOptions[0]?.textContent ?? "";
    valueEl.textContent = current;
    button.setAttribute("aria-label", name ? `${name}: ${current}` : current);
    button.disabled = select.disabled;
  };

  // Keep in step when code changes the options or sets .value / .selectedIndex.
  new MutationObserver(sync).observe(select, { childList: true, subtree: true, characterData: true, attributes: true });
  for (const prop of ["value", "selectedIndex"] as const) {
    const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, prop)!;
    Object.defineProperty(select, prop, {
      configurable: true,
      get() {
        return desc.get!.call(this);
      },
      set(v) {
        desc.set!.call(this, v);
        sync();
      },
    });
  }
  select.addEventListener("change", sync);
  sync();
}

export interface MenuItem {
  label: string;
  hint?: string;
  action: () => void;
}

/** A menu of actions that opens under `button`. */
export function menu(button: HTMLButtonElement, items: MenuItem[], footer?: HTMLElement): void {
  const id = `dd${++uid}`;
  const wrap = document.createElement("div");
  wrap.className = "dd";
  button.replaceWith(wrap);
  button.classList.add("dd-btn");
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-expanded", "false");
  button.setAttribute("aria-controls", `${id}-menu`);
  if (!button.querySelector(".dd-chevron")) button.insertAdjacentHTML("beforeend", CHEVRON);
  const list = document.createElement("ul");
  list.className = "dd-list dd-menu";
  list.id = `${id}-menu`;
  list.setAttribute("role", "menu");
  list.hidden = true;
  wrap.append(button, list);
  const ui = popup(wrap, button, list, () => [...list.querySelectorAll<HTMLElement>("[role=menuitem]")], () => 0);
  items.forEach((item, i) => {
    const li = document.createElement("li");
    li.id = `${id}-i${i}`;
    li.setAttribute("role", "menuitem");
    const strong = document.createElement("span");
    strong.textContent = item.label;
    li.append(strong);
    if (item.hint) {
      const small = document.createElement("small");
      small.textContent = item.hint;
      li.append(small);
    }
    li.addEventListener("click", () => {
      ui.close(true);
      item.action();
    });
    list.append(li);
  });
  if (footer) {
    const li = document.createElement("li");
    li.className = "dd-footer";
    li.setAttribute("role", "none");
    li.append(footer);
    list.append(li);
  }
}
