import { get, put } from "@vercel/blob";
import { randomUUID } from "node:crypto";

const PATH = "harmony/settings/contracts.json";
export const CONTRACT_CATEGORIES = ["entreprise", "famille_groupe"];
export const CONTRACT_SERVICES = ["repair", "impound", "displacement"];

export async function listContracts() {
  const stored = await get(PATH, { access: "private" });
  if (!stored) return [];
  const contracts = JSON.parse(await new Response(stored.stream).text());
  return contracts.map((contract) => {
    const authorizedPeople = Array.isArray(contract.authorizedPeople) ? contract.authorizedPeople : [];
    const members = Array.isArray(contract.members) ? contract.members.map((member) => ({
      ...member,
      employeeNumber: typeof member.employeeNumber === "string" ? member.employeeNumber : "",
      id: typeof member.id === "string" && member.id ? member.id : member.employeeNumber || randomUUID(),
    })) : [];
    const invoicePrice = Number.isSafeInteger(contract.invoicePrice) && contract.invoicePrice >= 0
      ? contract.invoicePrice
      : Number.isSafeInteger(contract.weeklyPrice) && contract.weeklyPrice >= 0 ? contract.weeklyPrice : 0;
    return {
      ...contract,
      category: ["famille", "groupe"].includes(contract.category) ? "famille_groupe" : contract.category,
      declaredMembers: Number.isSafeInteger(contract.declaredMembers) && contract.declaredMembers > 0 ? contract.declaredMembers : null,
      pricingMode: contract.pricingMode === "per_member" ? "per_member" : "flat",
      responsibleName: typeof contract.responsibleName === "string" ? contract.responsibleName : "",
      contactName: typeof contract.contactName === "string" ? contract.contactName : "",
      startDate: typeof contract.startDate === "string" ? contract.startDate : "",
      weeklyPrice: invoicePrice,
      invoicePrice,
      contractTypeComment: typeof contract.contractTypeComment === "string" ? contract.contractTypeComment.slice(0, 2000) : "",
      vehicleTypesComment: typeof contract.vehicleTypesComment === "string" ? contract.vehicleTypesComment.slice(0, 2000) : "",
      restrictToPeople: typeof contract.restrictToPeople === "boolean" ? contract.restrictToPeople : authorizedPeople.length > 0,
      authorizedPeople,
      members,
    };
  });
}

export async function saveContracts(contracts) {
  await put(PATH, JSON.stringify(contracts), {
    access: "private", addRandomSuffix: false, allowOverwrite: true,
    contentType: "application/json",
  });
  return contracts;
}

export function makeContract({ name, category, services, responsibleName, declaredMembers, contactName, pricingMode, weeklyPrice, invoicePrice, contractTypeComment, vehicleTypesComment, startDate, restrictToPeople, authorizedPeople, members }, actorId) {
  const now = new Date().toISOString();
  return { id: randomUUID(), name, category, services, responsibleName, declaredMembers, contactName, pricingMode, weeklyPrice, invoicePrice, contractTypeComment, vehicleTypesComment, startDate, restrictToPeople, authorizedPeople, members, contractFile: null, createdAt: now, updatedAt: now, createdBy: actorId, updatedBy: actorId };
}

export function isValidContract(value) {
  return Boolean(
    value &&
    typeof value.name === "string" && value.name.trim().length >= 2 && value.name.trim().length <= 100 &&
    CONTRACT_CATEGORIES.includes(value.category) &&
    typeof value.responsibleName === "string" && value.responsibleName.length <= 100 &&
    (value.declaredMembers === null || Number.isSafeInteger(value.declaredMembers) && value.declaredMembers >= 1 && value.declaredMembers <= 10000) &&
    typeof value.contactName === "string" && value.contactName.length <= 100 &&
    ["flat", "per_member"].includes(value.pricingMode) &&
    Number.isSafeInteger(value.invoicePrice) && value.invoicePrice >= 0 && value.invoicePrice <= 1000000000 &&
    Number.isSafeInteger(value.weeklyPrice) && value.weeklyPrice === value.invoicePrice &&
    typeof value.contractTypeComment === "string" && value.contractTypeComment.length <= 2000 &&
    typeof value.vehicleTypesComment === "string" && value.vehicleTypesComment.length <= 2000 &&
    typeof value.startDate === "string" && (value.startDate === "" || /^\d{4}-\d{2}-\d{2}$/.test(value.startDate)) &&
    Array.isArray(value.services) && value.services.length >= 1 && value.services.length <= CONTRACT_SERVICES.length &&
    value.services.every((service) => CONTRACT_SERVICES.includes(service)) &&
    typeof value.restrictToPeople === "boolean" &&
    Array.isArray(value.authorizedPeople) && value.authorizedPeople.length <= 100 &&
    value.authorizedPeople.every((person) => person && typeof person.firstName === "string" && person.firstName.trim().length >= 1 && person.firstName.trim().length <= 60 && typeof person.lastName === "string" && person.lastName.trim().length >= 1 && person.lastName.trim().length <= 60 && (person.employeeNumber === "" || /^[\p{L}\p{N}_-]{2,24}$/u.test(person.employeeNumber))) &&
    Array.isArray(value.members) && value.members.length <= 5000 &&
    value.members.every((member) => member && typeof member.id === "string" && /^[\p{L}\p{N}_-]{2,64}$/u.test(member.id) && typeof member.firstName === "string" && member.firstName.trim().length >= 1 && member.firstName.trim().length <= 60 && typeof member.lastName === "string" && member.lastName.trim().length >= 1 && member.lastName.trim().length <= 60 && typeof member.employeeNumber === "string" && (member.employeeNumber === "" || /^[\p{L}\p{N}_-]{2,24}$/u.test(member.employeeNumber))) &&
    new Set(value.members.map((member) => member.id)).size === value.members.length &&
    new Set(value.members.filter((member) => member.employeeNumber).map((member) => member.employeeNumber.toLocaleLowerCase("fr"))).size === value.members.filter((member) => member.employeeNumber).length &&
    (value.restrictToPeople ? value.authorizedPeople.length >= 1 : value.authorizedPeople.length === 0)
  );
}

export function contractNameExists(contracts, name, category, exceptId = "") {
  const normalized = name.trim().toLocaleLowerCase("fr");
  return contracts.some((item) => item.id !== exceptId && item.category === category && item.name.trim().toLocaleLowerCase("fr") === normalized);
}

