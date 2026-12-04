// Header: client name, logo, support email and privacy notice from capm (cds.claims.client).
// The top bar stays hidden until the call ends, so no placeholder text flashes.
import { call } from "../api/client";

type ClientConfig = { name: string; logoUrl: string; supportEmail: string; privacyUrl: string };

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

/** Fills the header. A failed call shows the bar without a name; the form still works. */
export async function initClient(): Promise<void> {
  let c: Partial<ClientConfig> = {};
  try {
    c = await call<ClientConfig>("clientConfig", {});
  } catch {
    // no client details: neutral header
  }
  const name = c.name ?? "";
  byId("clientName").textContent = name;
  if (name) document.title = `Report a carrier claim | ${name}`;

  const logo = byId<HTMLImageElement>("clientLogo");
  if (c.logoUrl) {
    logo.src = c.logoUrl;
    logo.alt = name;
    logo.hidden = false;
  }

  const support = byId<HTMLAnchorElement>("supportLink");
  support.hidden = !c.supportEmail;
  if (c.supportEmail) support.href = `mailto:${c.supportEmail}`;

  const privacy = byId<HTMLAnchorElement>("privacyLink");
  privacy.hidden = !c.privacyUrl;
  if (c.privacyUrl) privacy.setAttribute("href", c.privacyUrl);

  byId("topbar").hidden = false;
}
