// Section 1: Look up. SmartInspect document + sequence number -> carrier and product from S/4.
// The other sections stay locked until a Look up succeeds. The 4 fields from S/4 cannot be changed (capm sets them again at submit).
// A document with more than one carrier: the customer selects the carrier number first (S/4, 4 Dec 2026).
import { call, type ApiErrorDetail } from "../api/client";
import { $, busy, type Field } from "../lib/dom";
import { clearFieldError, showCallError } from "../lib/errors";
import type { LookupCarrier, LookupRow } from "../models/claim";

/** The verified email and its form token, or null before the gate. */
type Session = () => { email: string; formToken: string } | null;

/** The two inputs of the Look up. */
const INPUTS = ["salesOrder", "lineItem"] as const;
/** Fields that come from S/4 and stay read only: the same list as LOCKED_FIELDS in capm lookup.js. */
const LOCKED = ["carrierNumber", "carrier_code", "materialNumber", "quantityOrdered"] as const;
/** Sections that open after a successful Look up. Review and submit stays open: Save draft and Delete draft are there. */
const SECTIONS = ["s1", "s2", "s3", "s4", "s5"];
/** Errors that belong under an input. Everything else goes to the strip, which has room for the longer messages. */
const INPUT_ERROR = /^(Enter the|Use digits)/;

/** The carrier select of section 1. Shown only when the document has more than one carrier. */
const PICK = "carrierPick";

/** The row of the last successful Look up with a carrier, or null. */
let found: LookupRow | null = null;
/** The last answer of the lookup action, with all carriers. Kept while the customer selects a carrier. */
let result: LookupRow | null = null;
/** Called after a Look up changed form values, so the draft saves them. */
let onFilled: () => void = () => {};

/** Information, warning or error text under the Look up row. textContent: values come from S/4. */
function tell(text: string, design: "Information" | "Positive" | "Negative" = "Information"): void {
  const strip = $("lookupMsg") as Field & { design?: string };
  strip.design = design;
  strip.textContent = text;
  strip.hidden = false;
}

/** Opens or locks sections 2 to 6 of the page. inert: no focus, no typing, no clicks. */
function setOpen(open: boolean): void {
  for (const id of SECTIONS) {
    $(id).inert = !open;
    $(id).classList.toggle("locked", !open);
  }
  for (const id of LOCKED) $(id).readonly = true; // also before a Look up: only S/4 fills them
}

/** The values the form shows now, to tell if a Look up changed anything. */
const snapshot = () => [...INPUTS, ...LOCKED, "unitOfMeasure_code"].map((id) => $(id).value ?? "").join("|");

/** Copies the S/4 values into the form. keepUnit: a resumed draft keeps the unit the customer chose. */
function fill(row: LookupRow, keepUnit: boolean): void {
  const before = snapshot();
  $("salesOrder").value = row.salesOrder ?? "";
  $("lineItem").value = row.lineItem ?? "";
  $("carrierNumber").value = row.carrierNumber ?? "";
  $("carrier_code").value = row.carrier_code ?? "";
  $("materialNumber").value = row.materialNumber ?? "";
  $("quantityOrdered").value = row.quantityOrdered === null || row.quantityOrdered === undefined ? "" : String(Number(row.quantityOrdered));
  // The unit is only a proposal: the customer can pick another one. A code that is not in the list is left out.
  const unit = row.unitOfMeasure_code ?? "";
  const known = [...$("unitOfMeasure_code").querySelectorAll<Field>("ui5-option")].some((o) => o.value === unit);
  if (unit && known && !(keepUnit && $("unitOfMeasure_code").value)) $("unitOfMeasure_code").value = unit;
  for (const id of [...INPUTS, ...LOCKED, "unitOfMeasure_code"]) clearFieldError(id);
  found = row;
  setOpen(true);
  if (snapshot() !== before) onFilled();
  const quantity = $("quantityOrdered").value ? `, quantity ordered ${$("quantityOrdered").value}` : "";
  tell(
    `Found: carrier number ${row.carrierNumber}, ${row.carrier}, product ${row.materialNumber}${quantity}. ` +
      "These details come from your order and cannot be changed. Fill in the other sections below.",
    "Positive",
  );
}

/** The carrier select with one option per carrier, and "Select" first. textContent: values come from S/4. */
function showPick(carriers: LookupCarrier[], selected: string): void {
  const select = $(PICK);
  select.replaceChildren();
  const first = document.createElement("ui5-option") as Field;
  first.value = "";
  first.textContent = "Select";
  select.append(first);
  for (const c of carriers) {
    const option = document.createElement("ui5-option") as Field;
    option.value = c.carrierNumber ?? "";
    option.textContent = c.carrier ? `${c.carrierNumber} (${c.carrier})` : (c.carrierNumber ?? "");
    select.append(option);
  }
  select.value = selected;
  $("carrierPickField").hidden = false;
}

function hidePick(): void {
  $("carrierPickField").hidden = true;
  $(PICK).replaceChildren();
  clearFieldError(PICK);
}

/** Locked fields empty and sections 2 to 6 locked. Saves the draft when this changed a value. */
function unfill(): void {
  const before = snapshot();
  found = null;
  for (const id of LOCKED) $(id).value = "";
  setOpen(false);
  if (snapshot() !== before) onFilled();
}

/** More carriers and none selected yet: the customer selects one. */
function askCarrier(count: number): void {
  unfill();
  tell(`We found ${count} carriers for this document and sequence number. Select your carrier number.`);
}

/** The answer of the lookup action: one carrier fills the form, more carriers show the select. */
function apply(row: LookupRow, keepUnit: boolean): void {
  result = row;
  const carriers = row.carriers ?? []; // capm before 4 Dec 2026 sends no carriers: one carrier
  if (carriers.length > 1) showPick(carriers, row.carrierNumber ?? "");
  else hidePick();
  if (row.carrierNumber || carriers.length <= 1) fill(row, keepUnit);
  else askCarrier(carriers.length);
}

/** The customer selected a carrier number: its values from the last Look up. */
function onPick(): void {
  clearFieldError(PICK);
  const carriers = result?.carriers ?? [];
  const chosen = carriers.find((c) => c.carrierNumber === $(PICK).value);
  if (!result || !chosen) {
    askCarrier(carriers.length);
    return;
  }
  fill({ ...result, ...chosen }, false);
}

/** The S/4 values off and the sections locked, for example after the document number changed. */
function clear(): void {
  if (!found && !result) return;
  found = null;
  result = null;
  hidePick();
  for (const id of LOCKED) $(id).value = "";
  setOpen(false);
  tell("The document or sequence number changed. Select Look up again.");
}

/** Calls the lookup action. quiet: a resumed draft, so no field focus on an error. */
async function lookUp(session: Session, keepUnit: boolean): Promise<void> {
  const s = session();
  if (!s) return; // the form is only reachable through the gate
  for (const id of INPUTS) clearFieldError(id);
  $("btnLookup").disabled = true;
  busy(true, "Looking up…");
  let row: LookupRow;
  try {
    row = await call<LookupRow>("lookup", {
      ...s,
      salesOrder: $("salesOrder").value?.trim() || null,
      lineItem: $("lineItem").value?.trim() || null,
      carrierNumber: $("carrierNumber").value?.trim() || null, // keeps the carrier of a draft or an earlier Look up
    });
  } catch (e) {
    const error = e as { message?: string; target?: string };
    if (error.target && INPUT_ERROR.test(error.message ?? "")) showCallError(e, "lookupMsg");
    else if (error.message && !(e instanceof TypeError)) tell(error.message, "Negative");
    else showCallError(e, "lookupMsg"); // no connection
    return;
  } finally {
    busy(false);
    updateLookupButton();
  }
  apply(row, keepUnit);
}

/** Look up needs both numbers (capm lookup.js). */
export function updateLookupButton(): void {
  const has = (id: string) => Boolean($(id).value?.trim());
  $("btnLookup").disabled = !INPUTS.every(has);
}

/** What Submit must report before anything else, or null when the Look up is complete. */
export function lookupProblem(): ApiErrorDetail | null {
  if (found) return null;
  if ((result?.carriers?.length ?? 0) > 1) return { message: "Select your carrier number", target: `claim/${PICK}` };
  return { message: "Select Look up to find your shipment first", target: "claim/salesOrder" };
}

/** The field to focus after the form opened: the first one the customer must fill. */
export const firstOpenField = (): string => (found ? "companyName" : result ? PICK : "salesOrder");

/** Wires the Look up button and locks sections 2 to 6. */
export function initLookup(session: Session, filledHook: () => void = () => {}): void {
  onFilled = filledHook;
  for (const id of INPUTS) {
    // input: typing and paste by the customer. A draft sets its values with change events only, so they do not clear.
    $(id).addEventListener("input", () => {
      clear();
      updateLookupButton();
    });
    $(id).addEventListener("change", updateLookupButton);
    $(id).addEventListener("keydown", (e) => {
      if ((e as KeyboardEvent).key === "Enter" && !$("btnLookup").disabled) void lookUp(session, false);
    });
  }
  updateLookupButton();
  setOpen(false);
  $("btnLookup").addEventListener("click", () => void lookUp(session, false));
  $(PICK).addEventListener("change", onPick);
  sessionOf = session;
}

let sessionOf: Session = () => null;

/**
 * After the form opened (empty or with a draft): a draft with both numbers looks up again,
 * so its locked fields show what S/4 has now. Otherwise the sections stay locked.
 */
export function startLookup(): Promise<void> {
  found = null;
  result = null;
  hidePick();
  setOpen(false);
  $("lookupMsg").hidden = true;
  updateLookupButton();
  if ($("btnLookup").disabled) {
    tell("Enter your document and sequence number, then select Look up. The other sections open when we find your shipment.");
    return Promise.resolve();
  }
  return lookUp(sessionOf, true);
}
