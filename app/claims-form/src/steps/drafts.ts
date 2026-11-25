// "Your drafts": open drafts first, then expired ones, then "Start a new claim".
import { $ } from "../lib/dom";
import { MAX_OPEN_DRAFTS, type DraftSummary } from "../models/draft";

type Actions = {
  open(id: string): void;
  copy(id: string): void;
  remove(id: string): void;
  restore(id: string): void;
  startNew(): void;
};

let actions: Actions;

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

function card(d: DraftSummary, full: boolean): HTMLElement {
  const box = document.createElement("div");
  box.className = "draft";
  const title = document.createElement("strong");
  title.textContent = d.title || `Draft started ${when(d.createdAt)}`; // the title comes from customer data
  const meta = document.createElement("div");
  meta.className = "hint";
  meta.textContent =
    d.state === "open"
      ? `Saved ${when(d.savedAt)} · ${d.fileCount} file${d.fileCount === 1 ? "" : "s"} · ${d.progress} of 4 sections · kept until ${day(d.expiresOn)}`
      : `Expired ${day(d.expiresOn)}`;
  const row = document.createElement("div");
  row.className = "actions";
  if (d.state === "open") row.append(button("Continue", () => actions.open(d.draftId), "Emphasized"));
  if (d.state === "expired" && d.canRestore) row.append(button("Restore", () => actions.restore(d.draftId), "Default", full));
  row.append(button("Copy", () => actions.copy(d.draftId), "Default", full), button("Delete", () => actions.remove(d.draftId), "Transparent"));
  box.append(title, meta, row);
  return box;
}

export function renderDrafts(list: DraftSummary[]): void {
  const open = list.filter((d) => d.state === "open");
  const expired = list.filter((d) => d.state === "expired");
  const full = open.length >= MAX_OPEN_DRAFTS;
  $("draftCount").textContent = `Your drafts (${open.length} of ${MAX_OPEN_DRAFTS})`;
  $("draftsOpen").replaceChildren(...open.map((d) => card(d, full)));
  $("draftsExpired").replaceChildren(...expired.map((d) => card(d, full)));
  $("expiredHead").hidden = !expired.length;
  $("btnNewDraft").disabled = full;
  $("draftsFull").hidden = !full;
}
