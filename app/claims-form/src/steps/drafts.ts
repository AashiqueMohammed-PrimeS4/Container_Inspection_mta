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

export function initDrafts(a: Actions): void {
  actions = a;
  $("btnNewDraft").addEventListener("click", () => actions.startNew());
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
  row.append(cell("Draft"), cell(expired ? "Expired" : "Last saved"), cell("Files"), cell("Sections"), cell(expired ? "" : "Kept until"), cell(""));
  return row;
}

function row(d: DraftSummary, full: boolean): HTMLElement {
  const open = d.state === "open";
  const r = document.createElement("div");
  r.className = "draft-row";
  r.dataset.draft = d.draftId;
  const actionsCell = cell("", "cell-actions");
  if (open) actionsCell.append(button("Continue", () => actions.open(d.draftId), "Emphasized"), button("Rename", () => actions.rename(d), "Transparent"));
  if (!open && d.canRestore) actionsCell.append(button("Restore", () => actions.restore(d.draftId), "Default", full));
  actionsCell.append(
    button("Copy details", () => actions.copy(d.draftId), "Default", full),
    button("Delete", () => actions.remove(d.draftId), "Transparent"),
  );
  r.append(
    cell(d.title || `Draft started ${when(d.createdAt)}`, "name"),
    open ? cell(when(d.savedAt), "", "Last saved") : cell(day(d.expiresOn), "", "Expired"),
    cell(String(d.fileCount), "", "Files"),
    cell(`${d.progress} of 4`, "", "Sections"),
    cell(open ? day(d.expiresOn) : "", "", open ? "Kept until" : ""),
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
    `${open.length} of ${MAX_OPEN_DRAFTS} drafts used. A draft is kept for ${KEEP_DAYS} days after your last change.`;
  $("draftsOpen").replaceChildren(...(open.length ? [header(false), ...open.map((d) => row(d, full))] : []));
  $("draftsExpired").replaceChildren(...(expired.length ? [header(true), ...expired.map((d) => row(d, full))] : []));
  $("expiredHead").hidden = !expired.length;
  $("btnNewDraft").disabled = full;
  $("draftsFull").hidden = !full;
}
