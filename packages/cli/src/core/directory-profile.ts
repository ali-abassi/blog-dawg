import type { DataRecord, GeneratedRow, JsonLd } from "./types.js";
import { escapeAttr as attr, escapeHtml as html } from "./util.js";

function text(data: DataRecord, key: string): string { return typeof data[key] === "string" ? data[key] as string : ""; }
function records(data: DataRecord, key: string): DataRecord[] { return Array.isArray(data[key]) ? (data[key] as DataRecord[]) : []; }
function strings(data: DataRecord, key: string): string[] { return Array.isArray(data[key]) ? (data[key] as string[]) : []; }
function phoneHref(value: string): string {
  const parts = value.split(/\s*(?:ext\.?|x)\s*/i);
  return `tel:${parts[0]!.replace(/[^+\d]/g, "")}${parts[1] ? `;ext=${parts[1].replace(/\D/g, "")}` : ""}`;
}
function link(href: string, label: string, className = ""): string { return `<a${className ? ` class="${className}"` : ""} href="${attr(href)}" rel="noopener">${html(label)}</a>`; }
function chips(data: DataRecord, key: string, title: string): string {
  const values = strings(data, key);
  return values.length ? `<section class="bk-directory-section"><h2>${html(title)}</h2><ul class="bk-directory-tags">${values.map(value => `<li>${html(value)}</li>`).join("")}</ul></section>` : "";
}
export function profileActions(row: GeneratedRow): string {
  const data = row.data, booking = text(data, "bookingUrl"), website = text(data, "website"), phone = text(data, "phone");
  if (text(data, "kind") === "resource" || !booking && !website && !phone) return "";
  const primary = booking || website || phoneHref(phone), label = booking ? text(data, "bookingLabel") || "Book an appointment" : website ? text(data, "websiteLabel") || "Visit website" : "Call";
  return `<nav class="bk-directory-actions" aria-label="Contact this listing">${link(primary, label, "bk-button")}${phone && primary !== phoneHref(phone) ? link(phoneHref(phone), phone) : ""}${booking && website ? link(website, text(data, "websiteLabel") || "Website") : ""}</nav>`;
}
export function profileSections(row: GeneratedRow): string {
  return chips(row.data, "services", "Services") + chips(row.data, "serviceAreas", "Areas served") + chips(row.data, "languages", "Languages") + chips(row.data, "accessibility", "Accessibility");
}
export function profileContact(row: GeneratedRow): string {
  const data = row.data, phone = text(data, "phone"), email = text(data, "email"), locations = records(data, "locations"), hours = records(data, "hours"), profiles = records(data, "profiles");
  const contact = phone || email ? `<section class="bk-directory-contact"><h2>Contact</h2>${phone ? link(phoneHref(phone), phone) : ""}${email ? link(`mailto:${encodeURIComponent(email)}`, email) : ""}</section>` : "";
  const offices = locations.map(location => {
    const address = [text(location, "street"), [text(location, "locality"), text(location, "region"), text(location, "postalCode")].filter(Boolean).join(", "), text(location, "country")].filter(Boolean);
    return `<div class="bk-directory-location"><h3>${html(text(location, "label") || text(location, "locality"))}</h3><address>${address.map(line => `<span>${html(line)}</span>`).join("")}</address>${text(location, "mapUrl") ? link(text(location, "mapUrl"), "View map ↗") : ""}${text(location, "phone") ? link(phoneHref(text(location, "phone")), text(location, "phone")) : ""}</div>`;
  }).join("");
  return contact + (offices ? `<section class="bk-directory-contact"><h2>${locations.length === 1 ? "Location" : "Locations"}</h2>${offices}</section>` : "") + (hours.length ? `<section class="bk-directory-contact"><h2>Hours</h2><dl class="bk-directory-hours">${hours.map(period => `<div><dt>${html(text(period, "label"))}</dt><dd>${html(text(period, "value"))}</dd></div>`).join("")}</dl></section>` : "") + (profiles.length ? `<section class="bk-directory-contact"><h2>Elsewhere</h2>${profiles.map(profile => link(text(profile, "href"), text(profile, "label"))).join("")}</section>` : "");
}
export function profileSchema(row: GeneratedRow, pageUrl: string): JsonLd | undefined {
  const data = row.data, kind = text(data, "kind"), type = kind === "business" ? "LocalBusiness" : kind === "person" ? "Person" : kind === "place" ? "Place" : "";
  if (!type) return undefined;
  const entity: JsonLd = { "@type": type, "@id": `${pageUrl}#listing`, name: row.title, description: row.description, url: text(data, "website") || pageUrl };
  const additions: Record<string, string | JsonLd[]> = {};
  for (const [key, field] of [["telephone", "phone"], ["email", "email"]]) if (text(data, field!)) additions[key!] = text(data, field!);
  const addresses = records(data, "locations").map(location => {
    const address: Record<string, string> = { "@type": "PostalAddress", addressLocality: text(location, "locality") };
    for (const [key, field] of [["streetAddress", "street"], ["addressRegion", "region"], ["postalCode", "postalCode"], ["addressCountry", "country"]]) if (text(location, field!)) address[key!] = text(location, field!);
    return address;
  });
  const sameAs = records(data, "profiles").map(profile => text(profile, "href"));
  return { ...entity, ...additions, ...(addresses.length ? { address: addresses } : {}), ...(sameAs.length ? { sameAs } : {}), ...(kind === "business" && strings(data, "serviceAreas").length ? { areaServed: strings(data, "serviceAreas") } : {}) };
}
