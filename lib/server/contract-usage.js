import { list, put, get } from "@vercel/blob";
import { randomUUID } from "node:crypto";
import { requireSitePermission } from "./permission-guard.js";
import { getActorPermissions } from "./site-access.js";
import { listContracts } from "./contracts.js";
import { isSameOrigin, json, methodNotAllowed } from "./http.js";

const SERVICE_LABELS = { repair: "Réparation", impound: "Fourrière", displacement: "Dépannage" };

function normalized(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("fr").replace(/\s+/g, " ").trim();
}

export function currentWeekKey() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const part = (type) => Number(parts.find((value) => value.type === type)?.value);
  const date = new Date(Date.UTC(part("year"), part("month") - 1, part("day")));
  date.setUTCDate(date.getUTCDate() + 3 - ((date.getUTCDay() + 6) % 7));
  const weekYear = date.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(weekYear, 0, 4));
  const week = 1 + Math.round(((date - firstThursday) / 86400000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return `${weekYear}-W${String(week).padStart(2, "0")}`;
}

export async function loadUsageEvents(contractId, weekKey) {
  const prefix = `harmony/contract-usage/${weekKey}/${contractId}/`;
  const events = [];
  let cursor;
  do {
    const page = await list({ prefix, cursor, limit: 1000, access: "private" });
    for (const item of page.blobs) {
      const blob = await get(item.pathname, { access: "private" });
      if (blob) {
        const event = JSON.parse(await new Response(blob.stream).text());
        events.push({ ...event, id: event.id || item.pathname.split("/").at(-1)?.replace(/\.json$/, "") || "" });
      }
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return events.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function usageSummary(events) {
  const counts = { repair: 0, impound: 0, displacement: 0 };
  const activeEvents = events.filter((event) => !event.voidedAt);
  for (const event of activeEvents) if (Object.hasOwn(counts, event.service)) counts[event.service] += 1;
  const members = new Map();
  for (const event of activeEvents) {
    if (!Object.hasOwn(counts, event.service)) continue;
    // Partner-level usage without a roster contributes to contract totals only.
    if (!event.memberNumber && !event.memberFirstName && !event.memberLastName) continue;
    const key = event.memberId || (event.memberNumber ? normalized(event.memberNumber) : normalized(event.memberName));
    if (!key) continue;
    if (!members.has(key)) members.set(key, { firstName: event.memberFirstName || "", lastName: event.memberLastName || "", employeeNumber: event.memberNumber || "", counts: { repair: 0, impound: 0, displacement: 0 } });
    members.get(key).counts[event.service] += 1;
  }
  return { counts, members: [...members.values()], recent: activeEvents.slice(0, 12).map((event) => ({ id: event.id, memberName: event.memberName, employeeNumber: event.memberNumber || "", service: event.service, actorName: event.actorName, createdAt: event.createdAt })) };
}

function isMemberAuthorized(contract, member) {
  if (!contract.restrictToPeople) return true;
  return (contract.authorizedPeople || []).some((person) => {
    if (person.employeeNumber && member.employeeNumber) return normalized(person.employeeNumber) === normalized(member.employeeNumber);
    return normalized(`${person.firstName} ${person.lastName}`) === normalized(`${member.firstName} ${member.lastName}`);
  });
}

export async function getWeeklyContractUsage(contracts) {
  const week = currentWeekKey();
  const summaries = {};
  for (const contract of contracts) {
    const events = await loadUsageEvents(contract.id, week);
    const summary = usageSummary(events);
    summaries[contract.id] = { counts: summary.counts, members: summary.members };
  }
  return { week, summaries };
}

export async function handleContractUsage(request, response) {
  if (!["GET", "POST", "DELETE"].includes(request.method)) return methodNotAllowed(response, ["GET", "POST", "DELETE"]);
  const action = { GET: "view", POST: "recordUsage", DELETE: "removeUsage" }[request.method];
  const actor = await requireSitePermission(request, response, "services", action);
  if (!actor) return;
  const actorName = actor.kind === "employee"
    ? `${actor.firstName} ${actor.lastName}`.trim()
    : actor.name || "Direction";
  const actorInfo = { name: actorName, firstName: actor.firstName || "", lastName: actor.lastName || "" };
  if (request.method === "GET") {
    const query = normalized(request.query?.q);
    const queryTokens = query.split(" ").filter(Boolean);
    if (query.length < 2) return json(response, 200, { employee: actorInfo, week: currentWeekKey(), results: [] });
    try {
      const week = currentWeekKey();
      const permissions = await getActorPermissions(actor);
      const canViewNotes = actor.kind !== "employee" || (permissions?.contracts?.view === true && permissions?.contracts?.viewNotes === true);
      const contracts = await listContracts();
      const results = [];
      for (const contract of contracts) {
        const partnerName = normalized(contract.name);
        const allTokensMatch = (text) => queryTokens.every((token) => text.includes(token));
        const nameMatch = partnerName.includes(query) || allTokensMatch(partnerName);
        const registeredMembers = Array.isArray(contract.members) ? contract.members : [];
        const eligibleMembers = registeredMembers.filter((member) => isMemberAuthorized(contract, member));
        const matchingMembers = eligibleMembers.filter((member) => {
          const memberName = normalized(`${member.firstName} ${member.lastName} ${member.employeeNumber} ${member.lastName} ${member.firstName}`);
          if (memberName.includes(query) || allTokensMatch(memberName)) return true;
          const mixedMatch = queryTokens.every((token) => partnerName.includes(token) || memberName.includes(token));
          return mixedMatch && queryTokens.some((token) => partnerName.includes(token)) && queryTokens.some((token) => memberName.includes(token));
        });
        if (!nameMatch && !matchingMembers.length) continue;
        const events = await loadUsageEvents(contract.id, week);
        const summary = usageSummary(events);
        results.push({
          id: contract.id,
          name: contract.name,
          category: contract.category,
          invoicePrice: contract.invoicePrice,
          ...(canViewNotes ? { contractTypeComment: contract.contractTypeComment, vehicleTypesComment: contract.vehicleTypesComment } : {}),
          services: contract.services,
          declaredMembers: contract.declaredMembers,
          restricted: Boolean(contract.restrictToPeople),
          members: eligibleMembers.map((member) => ({ ...member, id: member.id || member.employeeNumber })),
          memberListAvailable: eligibleMembers.length > 0,
          preselectedMemberId: !nameMatch && matchingMembers.length === 1 ? (matchingMembers[0].id || matchingMembers[0].employeeNumber) : "",
          matchingMembers: !nameMatch ? matchingMembers : [],
          counts: summary.counts,
          memberCounts: summary.members,
          recent: summary.recent,
        });
      }
      return json(response, 200, { employee: actorInfo, week, results });
    } catch { return json(response, 503, { error: "storage_unavailable" }); }
  }
  if (!["POST", "DELETE"].includes(request.method)) return methodNotAllowed(response, ["GET", "POST", "DELETE"]);
  if (!isSameOrigin(request)) return json(response, 403, { error: "invalid_origin" });
  const body = request.body || {};
  const contractId = typeof body.contractId === "string" ? body.contractId : "";
  const eventId = typeof body.eventId === "string" ? body.eventId : "";
  if (!/^[0-9a-f-]{36}$/i.test(contractId)) return json(response, 400, { error: "invalid_usage" });
  try {
    const contracts = await listContracts();
    const contract = contracts.find((item) => item.id === contractId);
    if (!contract) return json(response, 404, { error: "contract_not_found" });
    const week = currentWeekKey();
    if (request.method === "DELETE") {
      if (!/^[0-9a-f-]{36}$/i.test(eventId)) return json(response, 400, { error: "invalid_usage" });
      const eventPath = `harmony/contract-usage/${week}/${contractId}/${eventId}.json`;
      const stored = await get(eventPath, { access: "private" });
      if (!stored) return json(response, 404, { error: "usage_not_found" });
      const event = JSON.parse(await new Response(stored.stream).text());
      if (event.voidedAt) return json(response, 409, { error: "usage_already_removed" });
      const updated = { ...event, voidedAt: new Date().toISOString(), voidedBy: actor.id, voidedByName: actorName };
      await put(eventPath, JSON.stringify(updated), { access: "private", addRandomSuffix: false, allowOverwrite: true, contentType: "application/json" });
      return json(response, 200, { removed: true });
    }
    const service = typeof body.service === "string" ? body.service : "";
    if (!Object.hasOwn(SERVICE_LABELS, service)) return json(response, 400, { error: "invalid_usage" });
    if (!contract.services.includes(service)) return json(response, 403, { error: "service_not_allowed" });
    const memberId = typeof body.memberId === "string" ? body.memberId.trim() : "";
    const memberNumber = typeof body.memberNumber === "string" ? body.memberNumber.trim() : "";
    if (memberId && !/^[\p{L}\p{N}_-]{2,64}$/u.test(memberId)) return json(response, 400, { error: "invalid_usage" });
    const registeredMembers = Array.isArray(contract.members) ? contract.members : [];
    let member = null;
    if (memberId || memberNumber) {
      if (memberNumber && !/^[\p{L}\p{N}_-]{2,24}$/u.test(memberNumber)) return json(response, 400, { error: "invalid_usage" });
      if (!registeredMembers.length) return json(response, 409, { error: "member_list_empty" });
      member = registeredMembers.find((item) => (memberId && (item.id === memberId || (!item.id && item.employeeNumber === memberId)))
        || (memberNumber && normalized(item.employeeNumber) === normalized(memberNumber)));
      if (!member) return json(response, 404, { error: "member_not_found" });
      if (!isMemberAuthorized(contract, member)) return json(response, 403, { error: "member_not_authorized" });
    } else if (registeredMembers.length || contract.restrictToPeople) {
      return json(response, 400, { error: "member_required" });
    }
    const id = randomUUID();
    const memberName = member ? `${member.firstName} ${member.lastName}` : contract.name;
    const event = { id, contractId, week, service, memberId: member?.id || member?.employeeNumber || "", memberName, memberFirstName: member?.firstName || "", memberLastName: member?.lastName || "", memberNumber: member?.employeeNumber || "", actorEmployeeId: actor.id, actorName, createdAt: new Date().toISOString() };
    await put(`harmony/contract-usage/${week}/${contractId}/${id}.json`, JSON.stringify(event), { access: "private", addRandomSuffix: false, contentType: "application/json" });
    return json(response, 201, { event: { ...event, serviceLabel: SERVICE_LABELS[service] } });
  } catch { return json(response, 503, { error: "storage_unavailable" }); }
}
