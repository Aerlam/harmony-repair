import { requireSiteTab } from "./site-access.js";
import { listEmployees } from "./employees.js";
import { listContracts } from "./contracts.js";
import { currentWeekKey, loadUsageEvents } from "./contract-usage.js";
import { json, methodNotAllowed } from "./http.js";

const SERVICES = ["repair", "displacement", "impound"];
const COUNTS = () => ({ repair: 0, displacement: 0, impound: 0 });
const MECHANIC_ROLES = new Set(["Chef d’atelier", "Mécano confirmé", "Mécano", "Mécano apprenti", "Stagiaire", "Apprenti CP"]);
const ROLE_ORDER = ["Chef d’atelier", "Mécano confirmé", "Mécano", "Mécano apprenti", "Apprenti CP", "Stagiaire"];

function addCount(counts, service) {
  if (SERVICES.includes(service)) counts[service] += 1;
}

function personLabel(event) {
  return [event.memberFirstName, event.memberLastName].filter(Boolean).join(" ") || "Prestation au nom du groupe";
}

function addDetail(map, contract, event) {
  let partner = map.get(contract.id);
  if (!partner) {
    partner = { contractId: contract.id, name: contract.name, counts: COUNTS(), members: new Map() };
    map.set(contract.id, partner);
  }
  addCount(partner.counts, event.service);
  const memberKey = event.memberId || event.memberNumber || personLabel(event);
  let member = partner.members.get(memberKey);
  if (!member) {
    member = { name: personLabel(event), employeeNumber: event.memberNumber || "", counts: COUNTS() };
    partner.members.set(memberKey, member);
  }
  addCount(member.counts, event.service);
}

function serializeDetails(map) {
  return [...map.values()]
    .map((partner) => ({
      contractId: partner.contractId,
      name: partner.name,
      counts: partner.counts,
      members: [...partner.members.values()].sort((a, b) => a.name.localeCompare(b.name, "fr")),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
}

export async function handleStatistics(request, response) {
  const actor = await requireSiteTab(request, response, "statistics");
  if (!actor) return;
  if (request.method !== "GET") return methodNotAllowed(response, ["GET"]);

  try {
    const [allEmployees, contracts] = await Promise.all([listEmployees(), listContracts()]);
    const mechanics = allEmployees
      .filter((employee) => MECHANIC_ROLES.has(employee.garageRole))
      .sort((a, b) => ROLE_ORDER.indexOf(a.garageRole) - ROLE_ORDER.indexOf(b.garageRole)
        || a.lastName.localeCompare(b.lastName, "fr") || a.firstName.localeCompare(b.firstName, "fr"));
    const mechanicByDiscordId = new Map(mechanics.filter((employee) => employee.discordId).map((employee) => [employee.discordId, employee]));
    const employeeTotals = new Map(mechanics.map((employee) => [employee.id, {
      id: employee.id,
      firstName: employee.firstName,
      lastName: employee.lastName,
      employeeNumber: employee.employeeNumber,
      garageRole: employee.garageRole,
      discordLinked: Boolean(employee.discordId),
      counts: COUNTS(),
      details: new Map(),
    }]));
    const contractTotals = new Map(contracts.map((contract) => [contract.id, {
      id: contract.id,
      name: contract.name,
      category: contract.category,
      counts: COUNTS(),
      members: new Map(),
    }]));
    const unassigned = { counts: COUNTS(), details: new Map() };
    const week = currentWeekKey();

    for (let index = 0; index < contracts.length; index += 10) {
      await Promise.all(contracts.slice(index, index + 10).map(async (contract) => {
        const events = await loadUsageEvents(contract.id, week);
        const summary = contractTotals.get(contract.id);
        for (const event of events) {
          if (event.voidedAt || !SERVICES.includes(event.service)) continue;
          addCount(summary.counts, event.service);

          const memberKey = event.memberId || event.memberNumber || personLabel(event);
          let member = summary.members.get(memberKey);
          if (!member) {
            member = { name: personLabel(event), employeeNumber: event.memberNumber || "", counts: COUNTS() };
            summary.members.set(memberKey, member);
          }
          addCount(member.counts, event.service);

          const mechanic = mechanicByDiscordId.get(event.actorEmployeeId);
          if (mechanic) {
            const employee = employeeTotals.get(mechanic.id);
            addCount(employee.counts, event.service);
            addDetail(employee.details, contract, event);
          } else {
            addCount(unassigned.counts, event.service);
            addDetail(unassigned.details, contract, event);
          }
        }
      }));
    }

    return json(response, 200, {
      week,
      services: SERVICES,
      contracts: [...contractTotals.values()].map((contract) => ({
        ...contract,
        members: [...contract.members.values()].sort((a, b) => a.name.localeCompare(b.name, "fr")),
      })).sort((a, b) => a.name.localeCompare(b.name, "fr")),
      employees: [...employeeTotals.values()].map((employee) => ({ ...employee, details: serializeDetails(employee.details) })),
      unassigned: unassigned.counts.repair + unassigned.counts.displacement + unassigned.counts.impound
        ? { label: "Direction et personnel hors liste des mécanos", counts: unassigned.counts, details: serializeDetails(unassigned.details) }
        : null,
    });
  } catch {
    return json(response, 503, { error: "storage_unavailable" });
  }
}
