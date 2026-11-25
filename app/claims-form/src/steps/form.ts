// Step 2: the six-section form.
import { fillSelect } from "../api/client";
import { $, radio, show, type Field } from "../lib/dom";
import type { ApiErrorDetail } from "../api/client";
import { LABELS, REQUIRED_FIELDS, type ClaimInput, type FileInput } from "../models/claim";
import type { DraftData } from "../models/draft";

/** Reason codes with an extra rule. The codes come from VH_ClaimReasonSet in S/4. */
const REASON_TEMPERATURE = "06"; // needs the temperature logger file
const REASON_OTHER = "11"; // needs a free text

/** Resolves when the 8 lists are loaded, so a draft can select its values. */
export function initForm(): Promise<void> {
  // Every list comes from the S/4 value helps, in the order S/4 sends them.
  const lists = Promise.all([
    fillSelect("carrier_code", "/public/Carriers"),
    fillSelect("deliveryLocation", "/public/Plants"),
    fillSelect("reason", "/public/ClaimReasons"),
    fillSelect("issueFoundWhen", "/public/IssueTimings"),
    fillSelect("unitOfMeasure_code", "/public/UnitsOfMeasure"),
    fillSelect("currency_code", "/public/Currencies", "code"), // narrow field next to the value: USD
    fillSelect("requestedResolution", "/public/Resolutions"),
    fillSelect("productLocation", "/public/ProductLocations"),
  ]).then(() => undefined);

  // Whole numbers, Decimal(13,0) in S/4. ui5-input has no step property, so set it on the inner input.
  for (const id of ["quantityOrdered", "quantityAffected"]) Object.assign($(id), { _nativeInputAttributes: { min: 0, step: 1 } });
  Object.assign($("estimatedClaimValue"), {
    _nativeInputAttributes: { min: 0, step: 0.001 },
  }); // ClaimValue Decimal(14,3)

  // FS section 5: conditional fields
  $("reason").addEventListener("change", () => {
    const r = $("reason").value;
    show("reasonOtherField", r === REASON_OTHER);
    show("EV_09Field", r === REASON_TEMPERATURE);
  });
  for (const r of document.querySelectorAll('ui5-radio-button[name="carrierNotified"]'))
    r.addEventListener("change", () => show("dateCarrierNotifiedField", radio("carrierNotified") === "true"));
  return lists;
}

/** Reads every field into the submitClaim payload. */
export function readClaim(files: FileInput[], formOpenedAt: string, formToken: string): ClaimInput {
  const v = (id: string) => $(id).value?.trim() || undefined;
  const num = (id: string) => ($(id).value?.trim() ? Number($(id).value) : undefined);
  const bool = (name: string) => (radio(name) === undefined ? undefined : radio(name) === "true");
  return {
    companyName: v("companyName"),
    customerAccountNumber: v("customerAccountNumber"),
    contactName: v("contactName"),
    email: ($("email").value ?? "").trim(),
    phone: v("phone"),
    preferredContactMethod: v("preferredContactMethod"),
    ccEmails: v("ccEmails"),
    salesOrder: v("salesOrder"),
    lineItem: v("lineItem"),
    delivery: v("delivery"),
    lotBatchNumber: v("lotBatchNumber"),
    customerPoNumber: v("customerPoNumber"),
    carrierNumber: v("carrierNumber"),
    sealNumber: v("sealNumber"),
    shipment: v("shipment"),
    carrier_code: v("carrier_code"),
    billOfLading: v("billOfLading"),
    deliveryLocation: v("deliveryLocation"),
    shipDate: v("shipDate"),
    dateReceived: v("dateReceived"),
    reason: v("reason"),
    reasonOther: v("reasonOther"),
    issueFoundWhen: v("issueFoundWhen"),
    description: v("description"),
    damageNotedOnReceipt: bool("damageNotedOnReceipt"),
    carrierNotified: bool("carrierNotified"),
    dateCarrierNotified: v("dateCarrierNotified"),
    materialNumber: v("materialNumber"),
    quantityOrdered: num("quantityOrdered"),
    quantityAffected: num("quantityAffected"),
    unitOfMeasure_code: v("unitOfMeasure_code"),
    currency_code: v("currency_code"),
    estimatedClaimValue: num("estimatedClaimValue"),
    requestedResolution: v("requestedResolution"),
    productLocation: v("productLocation"),
    files,
    accuracyDeclared: $("accuracyDeclared").checked,
    privacyConsented: $("privacyConsented").checked,
    formToken,
    website: $("website").value,
    formOpenedAt,
  };
}

/** The fields a draft keeps: readClaim without email, files, ticks, bot fields and token. */
export function readDraftData(): DraftData {
  const { email, files, accuracyDeclared, privacyConsented, formToken, website, formOpenedAt, ...data } = readClaim([], "", "");
  return data;
}

const RADIO_FIELDS = ["damageNotedOnReceipt", "carrierNotified"];

/** Puts draft values back into the form. A change event per field shows the conditional fields (reason, carrierNotified). */
export async function writeClaim(data: DraftData, lists: Promise<void>): Promise<void> {
  await lists;
  for (const [field, value] of Object.entries(data)) {
    if (value === undefined || value === null) continue;
    if (RADIO_FIELDS.includes(field)) {
      for (const r of document.querySelectorAll<Field>(`ui5-radio-button[name="${field}"]`)) {
        r.checked = (r as Field & { value?: string }).value === String(value);
        if (r.checked) r.dispatchEvent(new Event("change", { bubbles: true }));
      }
      continue;
    }
    const el = document.getElementById(field) as Field | null;
    if (!el) continue;
    el.value = String(value);
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
}

/** The required rules of the service, same messages and targets. */
export function checkRequired(c: ClaimInput): ApiErrorDetail[] {
  const errors: ApiErrorDetail[] = [];
  const report = (message: string, field: string) => errors.push({ message, target: `claim/${field}` });
  const missing = (field: string) => report(`${LABELS[field]} is required`, field);

  for (const field of REQUIRED_FIELDS) if (!String(c[field] ?? "").trim()) missing(field);
  if (typeof c.damageNotedOnReceipt !== "boolean") missing("damageNotedOnReceipt"); // CL-05
  if (!(Number(c.quantityAffected) > 0)) report("Quantity affected must be greater than 0", "quantityAffected"); // QV-03
  if (!c.salesOrder && !c.delivery) report("Provide a sales order or delivery number", "salesOrder"); // FR-02
  const slots = c.files.map((f) => f.slot);
  if (c.reason === REASON_OTHER && !c.reasonOther) missing("reasonOther"); // CL-02
  if (c.reason === REASON_TEMPERATURE && !slots.includes("EV_09")) report("Temperature logger data is required", "files"); // EV-09
  if (c.estimatedClaimValue != null && !c.currency_code) missing("currency_code"); // QV-05
  if (!slots.some((s) => /^EV_0[1-6]$/.test(s))) report("At least one photo is required", "files"); // FR-05
  for (const field of ["accuracyDeclared", "privacyConsented"] as const) // RS-01, RS-02
    if (!c[field]) report(`${LABELS[field]} must be accepted`, field);
  return errors;
}
