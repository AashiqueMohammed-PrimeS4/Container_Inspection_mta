// Before submit: a summary of what the customer entered. After submit (drafts on): the claim number in a dialog.
import { $ } from "../lib/dom";
import { DOCUMENT_SLOTS, PHOTO_SLOTS, type FileSlot } from "../models/claim";
import * as files from "../state/files";

type Dialog = HTMLElement & { open: boolean };
type Control = HTMLElement & { value?: string; selectedOption?: HTMLElement | null; checked?: boolean; text?: string };

const DATA_SECTIONS = ["s0", "s1", "s2", "s3", "s4"];
const CONTROLS = "ui5-input, ui5-textarea, ui5-date-picker, ui5-select, ui5-step-input";

let onSubmit: () => void = () => {};

/** The text a control shows: the option text of a select, otherwise its value. */
function shown(control: Control): string {
  if (control.localName === "ui5-select") return control.value ? (control.selectedOption?.textContent ?? "").trim() : "";
  return (control.value ?? "").trim();
}

/** Label and shown value of every filled field of one section. Hidden fields and the Look up button are left out. */
function fieldsOf(section: HTMLElement): [string, string][] {
  const rows: [string, string][] = [];
  for (const field of section.querySelectorAll<HTMLElement>(".field")) {
    if (field.closest("[hidden]")) continue;
    const label = (field.querySelector("ui5-label")?.textContent ?? "").replace(/\s+/g, " ").trim();
    const radios = [...field.querySelectorAll<Control>("ui5-radio-button")];
    const controls = [...field.querySelectorAll<Control>(CONTROLS)];
    // Estimated claim value has two controls: currency and amount, shown as "AED 450".
    const value = radios.length ? (radios.find((r) => r.checked)?.text ?? "") : controls.map(shown).filter(Boolean).join(" ");
    if (label && value) rows.push([label, value]);
  }
  return rows;
}

/** "Carrier doors" for a photo tile, the label for a document input. */
function slotName(slot: FileSlot): string {
  const tile = document.querySelector(`.tile[data-slot="${slot}"] .name`);
  const label = document.querySelector(`ui5-label[for="${slot}"]`);
  return ((tile ?? label)?.textContent ?? slot).replace(/\s+/g, " ").trim();
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** One section block with its heading, an Edit link, and label/value rows. textContent only: values are customer data. */
function block(id: string, title: string, rows: [string, string][]): HTMLElement {
  const div = document.createElement("div");
  div.className = "sum-block";
  const head = document.createElement("div");
  head.className = "sum-head";
  const h = document.createElement("h3");
  h.textContent = title;
  const edit = document.createElement("ui5-link") as HTMLElement & { accessibleName: string };
  edit.textContent = "Edit";
  edit.accessibleName = `Edit ${title}`;
  edit.addEventListener("click", () => {
    ($("summaryDialog") as Dialog).open = false;
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
  });
  head.append(h, edit);
  const dl = document.createElement("dl");
  for (const [k, v] of rows) {
    const dt = document.createElement("dt");
    dt.textContent = k;
    const dd = document.createElement("dd");
    dd.textContent = v;
    dl.append(dt, dd);
  }
  div.append(head, dl);
  return div;
}

/** Opens the summary. The caller has run all checks and saved the draft. */
export function openSummary(): void {
  const blocks = DATA_SECTIONS.map((id) => {
    const section = $(id);
    return block(id, section.querySelector("h2")?.textContent?.trim() ?? id, fieldsOf(section));
  });
  const fileRows: [string, string][] = [];
  for (const slot of [...PHOTO_SLOTS, ...DOCUMENT_SLOTS]) {
    const n = files.count(slot);
    if (n) fileRows.push([slotName(slot), plural(n, (PHOTO_SLOTS as readonly string[]).includes(slot) ? "photo" : "file")]);
  }
  blocks.push(block("s5", $("s5").querySelector("h2")?.textContent?.trim() ?? "Files", fileRows));
  $("summaryBody").replaceChildren(...blocks);
  ($("summaryDialog") as Dialog).open = true;
}

/** Shows the claim number after a draft submit. files: the files S/4 moved to the claim. */
export function openDone(caseId: string, fileCount: number): void {
  $("doneCaseId").textContent = caseId;
  $("doneFiles").textContent = `We sent a confirmation to your email. ${plural(fileCount, "file")} ${fileCount === 1 ? "is" : "are"} attached to the claim.`;
  ($("doneDialog") as Dialog).open = true;
}

export function initSummary(submit: () => void, startNew: () => void): void {
  onSubmit = submit;
  $("summaryBack").addEventListener("click", () => (($("summaryDialog") as Dialog).open = false));
  // Close first: a panel or an error after the call then shows on the page, not behind the dialog.
  $("summarySubmit").addEventListener("click", () => {
    ($("summaryDialog") as Dialog).open = false;
    onSubmit();
  });
  $("doneOk").addEventListener("click", () => (($("doneDialog") as Dialog).open = false));
  $("doneNew").addEventListener("click", () => {
    ($("doneDialog") as Dialog).open = false;
    startNew();
  });
  $("doneCopy").addEventListener("click", () => {
    void navigator.clipboard?.writeText($("doneCaseId").textContent ?? "").catch(() => undefined);
    $("doneCopy").textContent = "Copied";
    setTimeout(() => ($("doneCopy").textContent = "Copy"), 1500);
  });
}
