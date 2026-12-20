export const DEFAULT_RULES = {
  Patron: { salaryRate: 0.8, bonusRate: 0.3, quota: 0, minHours: 10 },
  "Co-patron": { salaryRate: 0.7, bonusRate: 0.3, quota: 0, minHours: 10 },
  DRH: { salaryRate: 0.6, bonusRate: 0.3, quota: 0, minHours: 5 },
  RH: { salaryRate: 0.6, bonusRate: 0.3, quota: 0, minHours: 5 },
  "Chef d’atelier": { salaryRate: 0.45, bonusRate: 0.2, quota: 50000, minHours: 14 },
  "Mécano confirmé": { salaryRate: 0.4, bonusRate: 0.1, quota: 100000, minHours: 14 },
  "Mécano": { salaryRate: 0.3, bonusRate: 0.1, quota: 125000, minHours: 14 },
  "Mécano apprenti": { salaryRate: 0.25, bonusRate: 0.1, quota: 150000, minHours: 14 },
  "Stagiaire": { salaryRate: 0.15, bonusRate: 0.1, quota: 50000, minHours: 5 },
  "Apprenti CP": { salaryRate: 0.25, bonusRate: 0.1, quota: 150000, minHours: 14 },
};

export const DEFAULT_DEDUCTIONS = {
  LTD: ["Salaires", "Essence", "Achats produits Farm", "Achats produits Fast Food", "Achat de containers WWI", "Événements publics", "Assurance"],
  Night: ["Salaires", "Essence", "Achats produits Farm", "Achats produits Night", "Achats produits Fast Food", "Journaux / radio (50 %)", "Contrats garage", "Événements publics", "Achat de containers WWI", "Assurance"],
  Garages: ["Salaires", "Essence", "Événements publics", "Achat de containers WWI", "Assurance"],
  Farm: ["Salaires", "Essence", "Achats produits Farm", "Achats produits Fast Food", "Contrats garage", "Événements publics", "Achat de containers WWI", "Assurance"],
  Services: ["Salaires", "Essence", "Achat de containers WWI", "Événements publics", "Assurance"],
  "Fast Food": ["Salaires", "Essence", "Achats produits Farm", "Achats produits Fast Food", "Contrats garage", "Événements publics", "Achat de containers WWI", "Assurance"],
};

export function calculatePayroll(input, rule, belowRate) {
  const total = input.invoices + input.runs;
  const quotaMet = total >= rule.quota;
  const salary = Math.round(total * (quotaMet ? rule.salaryRate : belowRate) * 100) / 100;
  const bonus = Math.round(total * (quotaMet ? rule.bonusRate : belowRate) * 100) / 100;
  return { total, quotaMet, hoursMet: input.minutes >= rule.minHours * 60, salary, bonus };
}
