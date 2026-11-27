// "Draft claims": a table of open drafts, then expired ones. "Start a new claim" sits above the table.
import { $ } from "../lib/dom";
import { KEEP_DAYS, MAX_OPEN_DRAFTS, type DraftSummary } from "../models/draft";

type Actions = {
  open(id: string): void;
  rename(d: DraftSummary): void;
  copy(id: string): void;
  remove(id: string): void;
  restore(id: string): void;
  startNew(): void;
};

let actions: Actions;

// The browser's language decides the format, for example "27 Nov, 15:56" or "Nov 27, 3:56 PM".
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });

type MenuItem = { text: string; run: () => void; disabled?: boolean; separatorBefore?: boolean };
type Menu = HTMLElement & { open: boolean; opener: HTMLElement | string };
/** The items of the row whose menu is open, by text. */
let menuItems = new Map<string, () => void>();

export function initDrafts(a: Actions): void {
  actions = a;
  $("btnNewDraft").addEventListener("click", () => actions.startNew());
  // Run the action after the menu closed: the menu gives focus back to its button, and a dialog opened before that loses focus.
  $("draftMenu").addEventListener("item-click", (e) => {
    const text = ((e as CustomEvent).detail?.item as HTMLElement & { text: string })?.text;
    const run = menuItems.get(text);
    $("draftMenu").addEventListener("close", () => run?.(), { once: true });
  });
}

/** Opens the one shared menu under the "More actions" button of a row. */
function openMenu(opener: HTMLElement, items: MenuItem[]): void {
  const menu = $("draftMenu") as Menu;
  menu.replaceChildren(
    ...items.flatMap((i) => {
      const item = document.createElement("ui5-menu-item") as HTMLElement & { text: string; disabled: boolean };
      item.text = i.text;
      item.disabled = Boolean(i.disabled);
      return i.separatorBefore ? [document.createElement("ui5-menu-separator"), item] : [item];
    }),
  );
  menuItems = new Map(items.map((i) => [i.text, i.run]));
  menu.opener = opener;
  menu.open = true;
}

/** The "⋯" button. Icon only, so it carries a name for screen readers and a tooltip. */
function moreButton(items: () => MenuItem[]): HTMLElement {
  const b = document.createElement("ui5-button") as HTMLElement & { icon: string; design: string; tooltip: string; accessibleName: string };
  b.icon = "overflow";
  b.design = "Transparent";
  b.tooltip = "More actions";
  b.accessibleName = "More actions";
  b.className = "more";
  b.addEventListener("click", () => openMenu(b, items()));
  return b;
}

function button(text: string, onClick: () => void, design = "Default", disabled = false): HTMLElement {
  const b = document.createElement("ui5-button") as HTMLElement & { design: string; disabled: boolean };
  b.textContent = text; // text only, never innerHTML
  b.design = design;
  b.disabled = disabled;
  b.addEventListener("click", onClick);
  return b;
}

/** One cell. label: the column name, shown before the value on phones. */
function cell(text: string, className = "", label = ""): HTMLElement {
  const c = document.createElement("div");
  if (className) c.className = className;
  if (label) c.dataset.label = label;
  c.textContent = text; // the title comes from customer data
  return c;
}

function header(expired: boolean): HTMLElement {
  const row = document.createElement("div");
  row.className = "draft-row head";
  row.append(cell("Draft"), cell(expired ? "Expired" : "Last saved"), cell("Files"), cell("Sections"), cell(expired ? "" : "Expires on"), cell(""));
  return row;
}

function row(d: DraftSummary, full: boolean): HTMLElement {
  const open = d.state === "open";
  const r = document.createElement("div");
  r.className = "draft-row";
  r.dataset.draft = d.draftId;
  const actionsCell = cell("", "cell-actions");
  // One main button, the rest in "More actions". Delete is last, after a line, and asks first (main.ts).
  if (open) actionsCell.append(button("Continue", () => actions.open(d.draftId), "Emphasized"));
  if (!open && d.canRestore) actionsCell.append(button("Restore", () => actions.restore(d.draftId), "Default", full));
  actionsCell.append(
    moreButton(() => [
      ...(open ? [{ text: "Rename", run: () => actions.rename(d) }] : []),
      { text: "Copy details", run: () => actions.copy(d.draftId), disabled: full },
      { text: "Delete", run: () => actions.remove(d.draftId), separatorBefore: true },
    ]),
  );
  r.append(
    cell(d.title || `Draft started ${when(d.createdAt)}`, "name"),
    open ? cell(when(d.savedAt), "", "Last saved") : cell(day(d.expiresOn), "", "Expired"),
    cell(String(d.fileCount), "", "Files"),
    cell(`${d.progress} of 4`, "", "Sections"),
    cell(open ? day(d.expiresOn) : "", "", open ? "Expires on" : ""),
    actionsCell,
  );
  return r;
}

export function renderDrafts(list: DraftSummary[]): void {
  const open = list.filter((d) => d.state === "open");
  const expired = list.filter((d) => d.state === "expired");
  const full = open.length >= MAX_OPEN_DRAFTS;
  $("draftCount").textContent = "Draft claims";
  $("draftUsage").textContent =
    `${open.length} of ${MAX_OPEN_DRAFTS} drafts used. A draft expires ${KEEP_DAYS} days after your last change.`;
  $("draftsOpen").replaceChildren(...(open.length ? [header(false), ...open.map((d) => row(d, full))] : []));
  $("draftsExpired").replaceChildren(...(expired.length ? [header(true), ...expired.map((d) => row(d, full))] : []));
  $("expiredHead").hidden = !expired.length;
  $("btnNewDraft").disabled = full;
  $("draftsFull").hidden = !full;
}
