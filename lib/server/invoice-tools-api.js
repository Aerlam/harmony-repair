import { get, put } from "@vercel/blob";
import { isSameOrigin, json, methodNotAllowed } from "./http.js";
import { requireSitePermission } from "./permission-guard.js";

const CATALOG_PATH = "harmony/invoices/service-catalog.json";
const NUMBER_PATH = "harmony/invoices/order-number.json";
const DEFAULT_CATALOG = [
  { id: "repair", category: "standard", name: "Réparation", unitPrice: 750 },
  { id: "impound", category: "standard", name: "Fourrière", unitPrice: 2000 },
  { id: "displacement", category: "standard", name: "Déplacement", unitPrice: 750 },
  { id: "repair-kit", category: "standard", name: "Kit de réparation", unitPrice: 2500 },
  { id: "fuel", category: "standard", name: "Bidon d’essence", unitPrice: 250 },
  { id: "cloth", category: "standard", name: "Chiffon", unitPrice: 50 },
  { id: "group-member", category: "group", name: "Famille / groupe — contrat au membre par semaine (5 déplacements, 5 réparations, 5 fourrières par membre)", unitPrice: 2000 },
  { id: "group-flat-29", category: "group", name: "Famille / groupe — forfait de 1 à 29 membres", unitPrice: 35000 },
  { id: "group-flat-30", category: "group", name: "Famille / groupe — forfait de 30 membres et plus", unitPrice: 65000 },
  { id: "business-member", category: "business", name: "Entreprise — contrat au membre par semaine (5 déplacements, 5 réparations, 5 fourrières par employé)", unitPrice: 3000 },
  { id: "business-flat-29", category: "business", name: "Entreprise — forfait de 1 à 29 employés", unitPrice: 45000 },
  { id: "business-flat-59", category: "business", name: "Entreprise — forfait de 30 à 59 employés", unitPrice: 75000 },
  { id: "business-flat-79", category: "business", name: "Entreprise — forfait de 60 à 79 employés", unitPrice: 100000 },
  { id: "business-flat-80", category: "business", name: "Entreprise — forfait de 80 employés et plus", unitPrice: 115000 },
];

async function readJson(path) {
  const blob = await get(path, { access: "private" });
  return blob ? JSON.parse(await new Response(blob.stream).text()) : null;
}

async function writeJson(path, value) {
  await put(path, JSON.stringify(value), {
    access: "private",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "application/json",
  });
}

function normalizeCatalog(items) {
  if (!Array.isArray(items) || items.length > 40) return null;
  const ids = new Set();
  const names = new Set();
  const normalized = [];
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const name = typeof item.name === "string" ? item.name.trim().replace(/\s+/g, " ") : "";
    const category = ["standard", "group", "business"].includes(item.category) ? item.category : "";
    const unitPrice = item.unitPrice === null ? null : Number(item.unitPrice);
    if (!/^[\w-]{1,60}$/.test(id) || id === "__manual__" || !category || !name || name.length > 120 || /[\u0000-\u001f]/.test(name)
      || (unitPrice !== null && (!Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > 1000000000))
      || ids.has(id) || names.has(name.toLocaleLowerCase("fr"))) return null;
    ids.add(id);
    names.add(name.toLocaleLowerCase("fr"));
    normalized.push({ id, category, name, unitPrice });
  }
  return normalized;
}

function formatOrderNumber(value) {
  return String(value).padStart(5, "0");
}

export async function handleInvoiceTools(request, response, resource) {
  const action = resource === "invoice-catalog"
    ? request.method === "PUT" ? "manageCatalog" : "view"
    : request.method === "POST" ? "generate" : "view";
  const actor = await requireSitePermission(request, response, "invoices", action);
  if (!actor) return;

  if (resource === "invoice-catalog") {
    if (request.method === "GET") {
      try {
        const stored = await readJson(CATALOG_PATH);
        const catalog = stored ? normalizeCatalog(stored.items) : DEFAULT_CATALOG;
        if (!catalog) return json(response, 503, { error: "storage_unavailable" });
        return json(response, 200, { items: catalog });
      } catch { return json(response, 503, { error: "storage_unavailable" }); }
    }
    if (request.method !== "PUT") return methodNotAllowed(response, ["GET", "PUT"]);
    if (!isSameOrigin(request)) return json(response, 403, { error: "invalid_origin" });
    const items = normalizeCatalog(request.body?.items);
    if (!items) return json(response, 400, { error: "invalid_invoice_catalog" });
    try {
      await writeJson(CATALOG_PATH, { items, updatedAt: new Date().toISOString() });
      return json(response, 200, { items });
    } catch { return json(response, 503, { error: "storage_unavailable" }); }
  }

  if (request.method === "GET") {
    try {
      const state = await readJson(NUMBER_PATH);
      const next = Number.isSafeInteger(state?.next) && state.next > 0 ? state.next : 1;
      return json(response, 200, { orderNumber: formatOrderNumber(next) });
    } catch { return json(response, 503, { error: "storage_unavailable" }); }
  }
  if (request.method !== "POST") return methodNotAllowed(response, ["GET", "POST"]);
  if (!isSameOrigin(request)) return json(response, 403, { error: "invalid_origin" });
  try {
    const state = await readJson(NUMBER_PATH);
    const next = Number.isSafeInteger(state?.next) && state.next > 0 ? state.next : 1;
    if (next >= 100000) return json(response, 409, { error: "invoice_number_limit" });
    await writeJson(NUMBER_PATH, { next: next + 1, updatedAt: new Date().toISOString() });
    return json(response, 200, { orderNumber: formatOrderNumber(next) });
  } catch { return json(response, 503, { error: "storage_unavailable" }); }
}
