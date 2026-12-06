import { isSameOrigin, json, methodNotAllowed } from "./http.js";
import { requireSitePermission } from "./permission-guard.js";
import { getActorPermissions } from "./site-access.js";
import { projectContract } from "./access-projection.js";
import { CONTRACT_SERVICES, contractNameExists, isValidContract, listContracts, makeContract, saveContracts } from "./contracts.js";
import { del, get, put } from "@vercel/blob";
import { Readable } from "node:stream";
import { randomUUID } from "node:crypto";
const MAX_CONTRACT_BYTES = 3 * 1024 * 1024;

function cleanContractDraft(draft = {}) {
  const cleanName = (value) => typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  const cleanComment = (value) => typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim().slice(0, 2000) : "";
  const authorizedPeople = Array.isArray(draft.authorizedPeople) ? draft.authorizedPeople.map((person) => ({
    firstName: cleanName(person?.firstName),
    lastName: cleanName(person?.lastName),
    employeeNumber: cleanName(person?.employeeNumber),
  })) : [];
  const members = Array.isArray(draft.members) ? draft.members.map((member) => ({
    id: /^[\p{L}\p{N}_-]{2,64}$/u.test(cleanName(member?.id)) ? cleanName(member.id) : randomUUID(),
    firstName: cleanName(member?.firstName),
    lastName: cleanName(member?.lastName),
    employeeNumber: cleanName(member?.employeeNumber),
  })) : [];
  const invoicePrice = Number.isSafeInteger(draft.invoicePrice) ? draft.invoicePrice : draft.weeklyPrice;
  return {
    name: cleanName(draft.name),
    category: ["entreprise", "famille_groupe"].includes(draft.category) ? draft.category : "famille_groupe",
    services: Array.isArray(draft.services) ? [...new Set(draft.services)] : [],
    responsibleName: cleanName(draft.responsibleName),
    declaredMembers: Number.isSafeInteger(draft.declaredMembers) && draft.declaredMembers > 0 ? draft.declaredMembers : null,
    contactName: cleanName(draft.contactName),
    pricingMode: draft.pricingMode === "per_member" ? "per_member" : "flat",
    weeklyPrice: invoicePrice,
    invoicePrice,
    contractTypeComment: cleanComment(draft.contractTypeComment),
    vehicleTypesComment: cleanComment(draft.vehicleTypesComment),
    startDate: typeof draft.startDate === "string" ? draft.startDate : "",
    restrictToPeople: typeof draft.restrictToPeople === "boolean" ? draft.restrictToPeople : authorizedPeople.length > 0,
    authorizedPeople,
    members,
  };
}

export async function handleContractCollection(request, response) {
  if (!["GET", "POST"].includes(request.method)) return methodNotAllowed(response, ["GET", "POST"]);
  const actor = await requireSitePermission(request, response, "contracts", request.method === "GET" ? "view" : "create");
  if (!actor) return;
  if (request.method === "GET") {
    try {
      const contracts = await listContracts();
      const { getWeeklyContractUsage } = await import("./contract-usage.js");
      const usage = await getWeeklyContractUsage(contracts);
      const permissions = await getActorPermissions(actor);
      const canViewPdf = actor.kind !== "employee" || permissions?.contracts?.viewPdf === true;
      const canViewNotes = actor.kind !== "employee" || permissions?.contracts?.viewNotes === true;
      return json(response, 200, { contracts: contracts.map((contract) => ({ ...projectContract(contract, canViewPdf, canViewNotes), weeklyUsage: usage.summaries[contract.id] })), week: usage.week, role: actor.garageRole || actor.role, kind: actor.kind || (actor.role === "admin" ? "admin" : "director"), name: actor.name });
    }
    catch { return json(response, 503, { error: "storage_unavailable" }); }
  }
  if (!isSameOrigin(request)) return json(response, 403, { error: "invalid_origin" });
  const contract = cleanContractDraft(request.body);
  if (!isValidContract(contract)) return json(response, 400, { error: "invalid_contract" });
  try {
    const contracts = await listContracts();
    if (contractNameExists(contracts, contract.name, contract.category)) return json(response, 409, { error: "contract_exists" });
    const created = makeContract(contract, actor.id);
    await saveContracts([...contracts, created]);
    return json(response, 201, { contract: created });
  } catch { return json(response, 503, { error: "storage_unavailable" }); }
}

export async function handleContractItem(request, response) {
  const resource = request.query?.resource;
  const isFile = resource === "contract-file";
  const isServiceOptions = resource === "service-options";
  if (isServiceOptions && request.method !== "PATCH") return methodNotAllowed(response, ["PATCH"]);
  if (isFile ? !["GET", "PUT", "DELETE"].includes(request.method) : !["PATCH", "DELETE"].includes(request.method)) return methodNotAllowed(response, isFile ? ["GET", "PUT", "DELETE"] : ["PATCH", "DELETE"]);
  const action = isServiceOptions
    ? "manageServices"
    : isFile
      ? (request.method === "GET" ? "viewPdf" : "managePdf")
      : ({ GET: "view", PATCH: "edit", DELETE: "delete" }[request.method]);
  const actor = await requireSitePermission(request, response, isServiceOptions ? "services" : "contracts", action);
  if (!actor) return;
  let permissions;
  try { permissions = await getActorPermissions(actor); }
  catch { return json(response, 503, { error: "storage_unavailable" }); }
  const canViewPdf = actor.kind !== "employee" || permissions?.contracts?.viewPdf === true;
  const canViewNotes = actor.kind !== "employee" || permissions?.contracts?.viewNotes === true;
  // PATCH updates contract data; protect it from cross-site requests just like
  // uploads and deletes. Every write method must pass the same origin check.
  if (["PATCH", "PUT", "DELETE"].includes(request.method) && !isSameOrigin(request)) return json(response, 403, { error: "invalid_origin" });
  const id = String(request.query?.id || "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json(response, 400, { error: "invalid_contract_id" });
  let operation = "load_contracts";
  let uploadedPathname = "";
  try {
    const contracts = await listContracts();
    const current = contracts.find((item) => item.id === id);
    if (!current) return json(response, 404, { error: "contract_not_found" });
    if (isServiceOptions) {
      const services = request.body?.services;
      if (!Array.isArray(services) || services.length < 1 || services.length > CONTRACT_SERVICES.length || !services.every((service) => CONTRACT_SERVICES.includes(service)) || new Set(services).size !== services.length) return json(response, 400, { error: "invalid_services" });
      const updated = { ...current, services, updatedAt: new Date().toISOString(), updatedBy: actor.id };
      await saveContracts(contracts.map((item) => item.id === id ? updated : item));
      return json(response, 200, { contract: projectContract(updated, canViewPdf, canViewNotes) });
    }
    if (isFile && request.method === "GET") {
      if (!current.contractFile?.pathname) return json(response, 404, { error: "contract_file_not_found" });
      const file = await get(current.contractFile.pathname, { access: "private" });
      if (!file) return json(response, 404, { error: "contract_file_not_found" });
      response.setHeader("Cache-Control", "private, no-store, max-age=0");
      response.setHeader("Content-Type", "application/pdf");
      response.setHeader("Content-Disposition", "inline; filename=\"contrat-partenaire.pdf\"");
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.status(200);
      Readable.fromWeb(file.stream).pipe(response);
      return;
    }
    if (isFile && request.method === "PUT") {
      const body = request.body || {};
      const encoded = typeof body.data === "string" ? body.data : "";
      if (encoded.length > Math.ceil(MAX_CONTRACT_BYTES * 4 / 3) + 8 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) return json(response, 400, { error: "invalid_contract_file" });
      const bytes = Buffer.from(encoded, "base64");
      if (!bytes.length || bytes.length > MAX_CONTRACT_BYTES) return json(response, 413, { error: "contract_file_too_large" });
      if (bytes.subarray(0, 5).toString() !== "%PDF-") return json(response, 415, { error: "unsupported_contract_file" });
      const pathname = `harmony/contracts/${id}/${randomUUID()}.pdf`;
      operation = "upload_private_blob";
      await put(pathname, bytes, { access: "private", addRandomSuffix: false, contentType: "application/pdf" });
      uploadedPathname = pathname;
      const originalName = typeof body.fileName === "string" ? body.fileName.split(/[\\/]/).pop() : "contrat.pdf";
      const filename = originalName.replace(/[^\p{L}\p{N}._() -]/gu, "").slice(0, 100) || "contrat.pdf";
      const updated = { ...current, contractFile: { pathname, filename, contentType: "application/pdf", size: bytes.length, uploadedAt: new Date().toISOString() }, updatedAt: new Date().toISOString(), updatedBy: actor.id };
      operation = "save_contract_file_reference";
      await saveContracts(contracts.map((item) => item.id === id ? updated : item));
      uploadedPathname = "";
      if (current.contractFile?.pathname) {
        try { await del(current.contractFile.pathname, { access: "private" }); }
        catch (error) { console.warn("[contract-file] previous file cleanup failed", error?.name || "unknown"); }
      }
      console.info("[contract-file] saved", bytes.length);
      return json(response, 200, { contract: projectContract(updated, canViewPdf, canViewNotes) });
    }
    if (isFile && request.method === "DELETE") {
      if (!current.contractFile?.pathname) return json(response, 404, { error: "contract_file_not_found" });
      const updated = { ...current, contractFile: null, updatedAt: new Date().toISOString(), updatedBy: actor.id };
      await saveContracts(contracts.map((item) => item.id === id ? updated : item));
      await del(current.contractFile.pathname, { access: "private" });
      return json(response, 200, { contract: projectContract(updated, canViewPdf, canViewNotes) });
    }
    if (request.method === "DELETE") {
      await saveContracts(contracts.filter((item) => item.id !== id));
      if (current.contractFile?.pathname) await del(current.contractFile.pathname, { access: "private" });
      return json(response, 200, { deleted: true });
    }
    // Merge the new compact form with legacy fields so older contracts keep
    // their category, start date, and any person-specific access restrictions.
    const draft = { ...current, ...(request.body || {}) };
    if (!canViewNotes) {
      draft.contractTypeComment = current.contractTypeComment || "";
      draft.vehicleTypesComment = current.vehicleTypesComment || "";
    }
    const updated = cleanContractDraft(draft);
    if (!isValidContract(updated)) return json(response, 400, { error: "invalid_contract" });
    const oldServices = [...(current.services || [])].sort();
    const newServices = [...updated.services].sort();
    if (actor.kind === "employee" && JSON.stringify(oldServices) !== JSON.stringify(newServices)
      && !await requireSitePermission(request, response, "services", "manageServices")) return;
    if (contractNameExists(contracts, updated.name, updated.category, id)) return json(response, 409, { error: "contract_exists" });
    const next = { ...current, ...updated, updatedAt: new Date().toISOString(), updatedBy: actor.id };
    await saveContracts(contracts.map((item) => item.id === id ? next : item));
    return json(response, 200, { contract: projectContract(next, canViewPdf, canViewNotes) });
  } catch (error) {
    if (uploadedPathname) {
      try { await del(uploadedPathname, { access: "private" }); }
      catch { console.warn("[contract-file] failed upload cleanup"); }
    }
    if (isFile && request.method === "PUT") {
      console.error("[contract-file] save failed", operation, error?.name || "unknown");
      return json(response, 503, { error: "contract_file_upload_failed" });
    }
    return json(response, 503, { error: "storage_unavailable" });
  }
}

