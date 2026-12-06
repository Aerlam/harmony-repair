export function projectEmployee(employee, canViewDocuments) {
  if (canViewDocuments) return employee;
  const document = (value) => value?.pathname ? { ...(value.id ? { id: value.id } : {}), present: true } : null;
  const diplomaSources = Array.isArray(employee.documents?.diplomas)
    ? employee.documents.diplomas
    : employee.documents?.diploma?.pathname ? [employee.documents.diploma] : [];
  const documents = {
    identity: document(employee.documents?.identity),
    license: document(employee.documents?.license),
    contract: document(employee.documents?.contract),
    diplomas: diplomaSources.map((item) => document(item)).filter(Boolean),
  };
  if (!documents.diplomas.length) delete documents.diplomas;
  return { ...employee, documents };
}

export function projectContract(contract, canViewPdf, canViewNotes = true) {
  let projected = contract;
  if (!canViewPdf && contract.contractFile) projected = { ...projected, contractFile: { filename: contract.contractFile.filename || "contrat.pdf" } };
  if (!canViewNotes) {
    projected = { ...projected };
    delete projected.contractTypeComment;
    delete projected.vehicleTypesComment;
  }
  return projected;
}
