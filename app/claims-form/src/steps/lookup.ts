// Section 1: Look up. SmartInspect document + sequence number -> carrier and product from S/4.
// The other sections stay locked until a Look up succeeds. The 4 fields from S/4 cannot be changed (capm sets them again at submit).
import { call } from "../api/client";
import { $, busy, type Field } from "../lib/dom";
import { clearFieldError, showCallError } from "../lib/errors";
import type { LookupRow } from "../models/claim";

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

/** The row of the last successful Look up, or null. */
let found: LookupRow | null = null;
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

/** The S/4 values off and the sections locked, for example after the document number changed. */
function clear(): void {
  if (!found) return;
  found = null;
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
  fill(row, keepUnit);
}

/** Look up needs both numbers (capm lookup.js). */
export function updateLookupButton(): void {
  const has = (id: string) => Boolean($(id).value?.trim());
  $("btnLookup").disabled = !INPUTS.every(has);
}

/** True after a successful Look up of the numbers the form shows now. */
export const lookedUp = (): boolean => found !== null;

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
  sessionOf = session;
}

let sessionOf: Session = () => null;

/**
 * After the form opened (empty or with a draft): a draft with both numbers looks up again,
 * so its locked fields show what S/4 has now. Otherwise the sections stay locked.
 */
export function startLookup(): Promise<void> {
  found = null;
  setOpen(false);
  $("lookupMsg").hidden = true;
  updateLookupButton();
  if ($("btnLookup").disabled) {
    tell("Enter your document and sequence number, then select Look up. The other sections open when we find your shipment.");
    return Promise.resolve();
  }
  return lookUp(sessionOf, true);
}
