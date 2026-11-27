// Draft shapes of the public service (srv/claims.cds) and the form-side rules.
import type { ClaimInput, FileSlot } from "./claim";

export type DraftState = "open" | "expired";

export type DraftSummary = {
  draftId: string;
  state: DraftState;
  title: string;
  refDoc: string;
  carrierNumber: string;
  progress: number;
  fileCount: number;
  version: number;
  createdAt: string;
  savedAt: string;
  expiresOn: string;
  canRestore: boolean;
};

export type DraftFile = { slot: FileSlot; seq: number; fileName: string; mimeType: string; size: number };
export type DraftDetail = DraftSummary & { ownTitle: string; schemaVersion: number; data: string; files: DraftFile[] };
export type DraftSaved = DraftSummary & { token: string | null };

/** The claim fields a draft keeps. Not kept: email (the owner), files (own rows), the two ticks, bot fields, token. */
export type DraftData = Partial<
  Omit<ClaimInput, "email" | "files" | "accuracyDeclared" | "privacyConsented" | "website" | "formOpenedAt" | "formToken">
>;

/** Save 3 s after the last edit. */
export const AUTOSAVE_MS = 3000;
export const MAX_OPEN_DRAFTS = 10;
/** S/4 keeps a draft this many days after the last save. */
export const KEEP_DAYS = 30;
/** From this age the form asks to check the contact and shipment details. */
export const STALE_DAYS = 30;
/** Copy keeps sections 1 and 2 without the carrier number (container) and the seal. */
export const COPY_FIELDS: (keyof DraftData)[] = [
  "companyName",
  "customerAccountNumber",
  "contactName",
  "phone",
  "preferredContactMethod",
  "ccEmails",
  "salesOrder",
  "lineItem",
  "delivery",
  "lotBatchNumber",
  "customerPoNumber",
  "shipment",
  "carrier_code",
  "billOfLading",
  "deliveryLocation",
  "shipDate",
  "dateReceived",
];
