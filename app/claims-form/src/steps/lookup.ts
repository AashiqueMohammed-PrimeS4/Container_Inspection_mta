// Section 2: Look up. Sales order (item) or delivery -> shipment details from S/4, the customer checks them.
import { call } from "../api/client";
import { $, busy, show, type Field } from "../lib/dom";
import { clearFieldError, showCallError } from "../lib/errors";
import type { LookupRow } from "../models/claim";

/** The verified email and its form token, or null before the gate. */
type Session = () => { email: string; formToken: string } | null;

/** LookupRow fields that fill a text input or date picker with the same id. */
const INPUTS = [
  "salesOrder",
  "lineItem",
  "delivery",
  "lotBatchNumber",
  "customerPoNumber",
  "carrierNumber",
  "sealNumber",
  "shipment",
  "billOfLading",
  "shipDate",
  "dateReceived",
] as const;

let rows: LookupRow[] = [];
/** Called after the form got values from a Look up, so the draft saves them. */
let onFilled: () => void = () => {};

/** Information or warning text under the Look up row. textContent: values come from S/4. */
function tell(text: string, design: "Information" | "Critical" = "Information"): void {
  const strip = $("lookupMsg") as Field & { design?: string };
  strip.design = design;
  strip.textContent = text;
  strip.hidden = false;
}

/** Selects the option whose code or text matches, case-insensitive. Returns false when none matches. */
function selectOption(id: string, wanted: string): boolean {
  const key = wanted.trim().toLowerCase();
  const option = [...$(id).querySelectorAll<Field>("ui5-option")].find(
    (o) => o.value && (o.value.toLowerCase() === key || (o.textContent ?? "").trim().toLowerCase() === key),
  );
  if (option) $(id).value = option.value;
  return Boolean(option);
}

/** Fields the last Look up filled. A new Look up clears them first, so no value of another delivery stays. */
let filled = new Set<string>();

/** Copies one row into the form. Fields the customer typed and S/4 left empty stay as they are. */
function fill(row: LookupRow): void {
  for (const id of filled) $(id).value = "";
  filled = new Set();
  for (const id of INPUTS) {
    const value = row[id];
    if (!value) continue;
    $(id).value = value;
    filled.add(id);
    clearFieldError(id);
  }
  const missing: string[] = [];
  for (const [id, value, what] of [
    ["deliveryLocation", row.deliveryLocation, `plant ${row.deliveryLocation}`],
    ["carrier_code", row.carrier, `carrier "${row.carrier}"`],
  ] as const) {
    if (!value) continue;
    clearFieldError(id);
    if (selectOption(id, value)) filled.add(id);
    else missing.push(what);
  }
  onFilled();
  updateLookupButton();
  if (missing.length) tell(`Filled from delivery ${row.delivery}. Not in our lists: ${missing.join(", ")}. Please pick them below.`, "Critical");
  else tell(`Filled from delivery ${row.delivery}. Please check the details below.`);
}

/** One option per delivery: "Delivery 0080003631, item 000010, carrier number MSCU4471209". */
function offer(list: LookupRow[]): void {
  const pick = $("lookupPick");
  pick.replaceChildren();
  const first = document.createElement("ui5-option") as Field;
  first.value = "";
  first.textContent = `Select one of ${list.length} deliveries`;
  pick.appendChild(first);
  list.forEach((row, i) => {
    const option = document.createElement("ui5-option") as Field;
    option.value = String(i);
    option.textContent = [`Delivery ${row.delivery}`, row.lineItem && `item ${row.lineItem}`, row.carrierNumber && `carrier number ${row.carrierNumber}`]
      .filter(Boolean)
      .join(", ");
    pick.appendChild(option);
  });
  pick.value = "";
  show("lookupPickField", true);
  tell(`We found ${list.length} deliveries. Select the one your claim is about.`);
}

async function lookUp(session: Session): Promise<void> {
  const s = session();
  if (!s) return; // the form is only reachable through the gate
  for (const id of ["salesOrder", "lineItem", "delivery"]) clearFieldError(id);
  show("lookupPickField", false);
  show("lookupMsg", false);
  $("btnLookup").disabled = true;
  busy(true, "Looking up…");
  try {
    rows = await call<{ value: LookupRow[] }>("lookup", {
      ...s,
      salesOrder: $("salesOrder").value?.trim() || null,
      lineItem: $("lineItem").value?.trim() || null,
      delivery: $("delivery").value?.trim() || null,
    }).then((r) => r.value ?? []);
  } catch (e) {
    showCallError(e, "lookupMsg"); // wrong number: under its field; S/4 down: in the strip
    return;
  } finally {
    busy(false);
    updateLookupButton();
  }
  if (!rows.length) tell("We found no shipment for this number. Please check it, or enter the details yourself.", "Critical");
  else if (rows.length === 1) fill(rows[0]);
  else offer(rows);
}

/** Look up needs a sales order or a delivery number. A line item alone is not enough (capm lookup.js). */
export function updateLookupButton(): void {
  const has = (id: string) => Boolean($(id).value?.trim());
  $("btnLookup").disabled = !(has("salesOrder") || has("delivery"));
}

/** Wires the Look up button and the delivery select. */
export function initLookup(session: Session, filledHook: () => void = () => {}): void {
  onFilled = filledHook;
  // input: typing and paste; change: autofill and values set by the page.
  for (const id of ["salesOrder", "lineItem", "delivery"])
    for (const type of ["input", "change"]) $(id).addEventListener(type, updateLookupButton);
  updateLookupButton();
  $("btnLookup").addEventListener("click", () => lookUp(session));
  $("lookupPick").addEventListener("change", () => {
    const row = rows[Number($("lookupPick").value)];
    if ($("lookupPick").value !== "" && row) fill(row);
  });
}

/** Back to the gate: hide the result of the last Look up. */
export function resetLookup(): void {
  rows = [];
  filled = new Set();
  show("lookupPickField", false);
  show("lookupMsg", false);
}
