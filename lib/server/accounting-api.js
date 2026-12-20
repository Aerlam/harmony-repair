import { get, list, put, del } from "@vercel/blob";
import { randomUUID } from "node:crypto";
import { GARAGE_ROLES, listEmployees } from "./employees.js";
import { requireSitePermission } from "./permission-guard.js";
import { isSameOrigin, json, methodNotAllowed } from "./http.js";
import { currentWeekKey } from "./contract-usage.js";
import { DEFAULT_RULES, DEFAULT_DEDUCTIONS, calculatePayroll } from "../../accounting/calculations.js";

const ROOT = "harmony/accounting/";
const SETTINGS = ROOT + "settings.json";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPES = ["Contrat", "Achat", "Dépense déductible", "Autre recette", "Autre dépense"];
const validWeek = (week) => typeof week === "string" && /^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/.test(week);
const amount = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1000000000;
const rate = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1;
const text = (value, max) => typeof value === "string" && value.trim().length > 0 && value.trim().length <= max && !/[\u0000-\u001f]/.test(value);
const optionalText = (value, max) => value === "" || text(value, max);
const weekRoot = (week) => ROOT + "weeks/" + week + "/";

async function read(path) {
  const blob = await get(path, { access: "private" });
  return blob ? JSON.parse(await new Response(blob.stream).text()) : null;
}

async function write(path, value) {
  await put(path, JSON.stringify(value), {
    access: "private", addRandomSuffix: false, allowOverwrite: true, contentType: "application/json",
  });
}

async function readMany(prefix) {
  const records = [];
  let cursor;
  do {
    const page = await list({ prefix, cursor, limit: 1000, access: "private" });
    const paths = page.blobs.filter((entry) => entry.pathname.endsWith(".json")).map((entry) => entry.pathname);
    for (let index = 0; index < paths.length; index += 20) {
      records.push(...(await Promise.all(paths.slice(index, index + 20).map(read))).filter(Boolean));
    }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return records;
}

async function settings() {
  const saved = await read(SETTINGS);
  return saved || { rules: structuredClone(DEFAULT_RULES), belowRate: 0.1, deductions: structuredClone(DEFAULT_DEDUCTIONS) };
}

function validSettings(value) {
  if (!value || !rate(value.belowRate) || !value.rules || !value.deductions) return false;
  for (const role of GARAGE_ROLES) {
    const rule = value.rules[role];
    if (!rule || !rate(rule.salaryRate) || !rate(rule.bonusRate) || !amount(rule.quota)
      || !Number.isInteger(rule.minHours) || rule.minHours < 0 || rule.minHours > 168) return false;
  }
  for (const category of Object.keys(DEFAULT_DEDUCTIONS)) {
    const items = value.deductions[category];
    if (!Array.isArray(items) || items.length > 50 || !items.every((item) => text(item, 100))
      || new Set(items.map((item) => item.trim().toLocaleLowerCase("fr"))).size !== items.length) return false;
  }
  return true;
}

function dateWeek(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "";
  const date = new Date(value + "T12:00:00Z");
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return "";
  date.setUTCDate(date.getUTCDate() + 3 - ((date.getUTCDay() + 6) % 7));
  const year = date.getUTCFullYear();
  const first = new Date(Date.UTC(year, 0, 4));
  const number = 1 + Math.round(((date - first) / 86400000 - 3 + ((first.getUTCDay() + 6) % 7)) / 7);
  return year + "-W" + String(number).padStart(2, "0");
}

export async function handleAccounting(request, response) {
  const actor = await requireSitePermission(request, response, "accounting", "view");
  if (!actor) return;
  const section = request.query?.section || "week";
  const week = request.query?.week || currentWeekKey();
  if (!validWeek(week)) return json(response, 400, { error: "invalid_week" });
  const allowed = async (action) => Boolean(await requireSitePermission(request, response, "accounting", action));
  if (request.method === "GET") {
    try {
      if (section === "profiles") {
        if (!await allowed("viewProfiles")) return;
        return json(response, 200, { profiles: await readMany(ROOT + "profiles/") });
      }
      if (section !== "week") return json(response, 400, { error: "invalid_section" });
      const [config, employees, payroll, entries, bank] = await Promise.all([
        settings(), listEmployees(), readMany(weekRoot(week) + "payroll/"),
        readMany(weekRoot(week) + "ledger/"), read(weekRoot(week) + "bank.json"),
      ]);
      const saved = new Map(payroll.map((record) => [record.employeeId, record]));
      const people = new Map(employees.map((employee) => [employee.id, {
        id: employee.id, name: employee.firstName + " " + employee.lastName,
        number: employee.employeeNumber, role: employee.garageRole,
      }]));
      for (const record of payroll) if (!people.has(record.employeeId)) people.set(record.employeeId, {
        id: record.employeeId, name: record.name, number: record.number, role: record.role, archived: true,
      });
      const rows = [...people.values()].map((person) => {
        const record = saved.get(person.id);
        const role = record?.role || person.role;
        const rule = record?.rule || config.rules[role];
        const belowRate = record?.belowRate ?? config.belowRate;
        const input = { invoices: record?.invoices || 0, runs: record?.runs || 0, employeeShare: record?.employeeShare || 0, minutes: record?.minutes || 0 };
        return { ...person, currentRole: person.role, role, ...input, rule, belowRate, saved: Boolean(record), ...calculatePayroll(input, rule, belowRate) };
      });
      const actions = {};
      if (actor.kind !== "employee") {
        for (const key of ["manageLedger", "managePayroll", "manageRules", "viewProfiles", "manageProfiles"]) actions[key] = true;
      } else {
        const { getActorPermissions } = await import("./site-access.js");
        const permissions = (await getActorPermissions(actor)).accounting;
        for (const key of ["manageLedger", "managePayroll", "manageRules", "viewProfiles", "manageProfiles"]) actions[key] = permissions?.[key] === true;
      }
      return json(response, 200, { week, rows, entries: entries.sort((a, b) => a.date.localeCompare(b.date)), bank, config, actions });
    } catch { return json(response, 503, { error: "storage_unavailable" }); }
  }
  if (!["POST", "DELETE"].includes(request.method)) return methodNotAllowed(response, ["GET", "POST", "DELETE"]);
  if (!isSameOrigin(request)) return json(response, 403, { error: "invalid_origin" });
  const body = request.body || {};
  const action = { ledger: "manageLedger", bank: "manageLedger", payroll: "managePayroll", settings: "manageRules", profile: "manageProfiles" }[section === "week" ? body.section : section];
  if (!action) return json(response, 400, { error: "invalid_section" });
  if (!await allowed(action)) return;
  const target = section === "week" ? body.section : section;
  try {
    if (request.method === "DELETE") {
      if (target !== "ledger" || !UUID.test(body.id || "")) return json(response, 400, { error: "invalid_record" });
      const path = weekRoot(week) + "ledger/" + body.id + ".json";
      if (await read(path)) await del(path);
      return json(response, 200, { ok: true });
    }
    const stamp = { updatedAt: new Date().toISOString(), updatedBy: actor.id };
    if (target === "ledger") {
      if (!TYPES.includes(body.type) || !text(body.label, 150) || !amount(body.amount) || body.amount === 0
        || dateWeek(body.date) !== week || (body.id && !UUID.test(body.id))
        || !optionalText(body.category || "", 100)) return json(response, 400, { error: "invalid_record" });
      if (body.type === "Dépense déductible") {
        const config = await settings();
        if (!Object.hasOwn(config.deductions, body.category)
          || !config.deductions[body.category].includes(body.label)) return json(response, 400, { error: "invalid_record" });
      }
      const id = body.id || randomUUID();
      const record = { id, type: body.type, label: body.label.trim(), amount: body.amount, date: body.date, category: body.category || "", ...stamp };
      await write(weekRoot(week) + "ledger/" + id + ".json", record);
    } else if (target === "bank") {
      if (!text(body.label, 60) || typeof body.opening !== "number" || !Number.isFinite(body.opening)
        || Math.abs(body.opening) > 1000000000) return json(response, 400, { error: "invalid_record" });
      await write(weekRoot(week) + "bank.json", { label: body.label.trim(), opening: body.opening, ...stamp });
    } else if (target === "payroll") {
      if (!UUID.test(body.employeeId || "") || !amount(body.invoices) || !amount(body.runs) || !amount(body.employeeShare ?? 0)
        || !Number.isInteger(body.minutes) || body.minutes < 0 || body.minutes > 10080) return json(response, 400, { error: "invalid_record" });
      const path = weekRoot(week) + "payroll/" + body.employeeId + ".json";
      const previous = await read(path);
      const employee = (await listEmployees()).find((item) => item.id === body.employeeId);
      if (!employee && !previous) return json(response, 404, { error: "employee_not_found" });
      const config = await settings();
      const snapshot = previous && body.useCurrentRules !== true;
      const role = snapshot ? previous.role : employee?.garageRole || previous.role;
      const rule = snapshot ? previous.rule : config.rules[role];
      const belowRate = snapshot ? previous.belowRate : config.belowRate;
      if (!rule) return json(response, 400, { error: "invalid_record" });
      await write(path, {
        employeeId: body.employeeId, name: employee ? employee.firstName + " " + employee.lastName : previous.name,
        number: employee?.employeeNumber || previous?.number || "", role, rule, belowRate,
        invoices: body.invoices, runs: body.runs, employeeShare: body.employeeShare ?? 0, minutes: body.minutes, ...stamp,
      });
    } else if (target === "settings") {
      if (!validSettings(body.config)) return json(response, 400, { error: "invalid_record" });
      const { rules, belowRate, deductions } = body.config;
      await write(SETTINGS, { rules, belowRate, deductions, ...stamp });
    } else if (target === "profile") {
      if (!UUID.test(body.employeeId || "") || !optionalText(body.phone, 40) || !optionalText(body.rib, 80)
        || !(body.hired === "" || (typeof body.hired === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.hired) && dateWeek(body.hired)))) {
        return json(response, 400, { error: "invalid_record" });
      }
      if (!(await listEmployees()).some((item) => item.id === body.employeeId)) return json(response, 404, { error: "employee_not_found" });
      await write(ROOT + "profiles/" + body.employeeId + ".json", {
        employeeId: body.employeeId, phone: body.phone, rib: body.rib, hired: body.hired, ...stamp,
      });
    } else return json(response, 400, { error: "invalid_section" });
    return json(response, 200, { ok: true });
  } catch { return json(response, 503, { error: "storage_unavailable" }); }
}
