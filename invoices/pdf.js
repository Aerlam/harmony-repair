const jsPDF = window.jspdf?.jsPDF;
const PAGE_HEIGHT = 841.89;
const CYAN = [63, 192, 255];
const INK = [15, 25, 33];
const MUTED = [89, 107, 118];

function safeFileName(value) {
  const normalized = String(value || "facture").normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  return normalized.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "facture";
}

function wrap(doc, value, width) {
  const lines = doc.splitTextToSize(String(value || ""), width);
  return Array.isArray(lines) ? lines : [lines];
}

function drawWrapped(doc, text, x, y, width, lineHeight = 14) {
  const lines = wrap(doc, text, width);
  doc.text(lines, x, y);
  return y + lines.length * lineHeight;
}

function drawTableHeader(doc, y) {
  const x = 104;
  const width = 462;
  doc.setFillColor(...CYAN);
  doc.rect(x, y, width, 34, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("Qté", x + 24, y + 22, { align: "center" });
  doc.text("Désignation", x + 66, y + 22);
  doc.text("Prix unit. HT", x + 331, y + 22, { align: "center" });
  doc.text("Montant HT", x + 416, y + 22, { align: "center" });
  return y + 34;
}

async function logoDataUrl() {
  const response = await fetch("/assets/harmony-logo.png", { credentials: "same-origin", cache: "force-cache" });
  if (!response.ok) throw new Error("logo_unavailable");
  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return `data:image/png;base64,${btoa(binary)}`;
}

function drawFooter(doc, data, y) {
  const safeY = Math.min(Math.max(y, 610), 710);
  doc.setDrawColor(31, 44, 53);
  doc.setLineWidth(1.3);
  doc.line(104, safeY, 566, safeY);
  doc.setTextColor(...CYAN);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("Conditions et modalités de paiement", 104, safeY + 27);
  doc.setTextColor(...INK);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  let nextY = safeY + 47;
  const terms = data.paymentTerms?.trim() || "À préciser avec le client.";
  nextY = drawWrapped(doc, terms, 104, nextY, 450, 13);
  const details = data.paymentDetails?.trim();
  if (details) {
    nextY += 7;
    drawWrapped(doc, details, 104, nextY, 450, 13);
  }
  doc.setTextColor(...MUTED);
  doc.setFontSize(8);
  doc.text("Harmony Repair · Facture générée depuis le portail du garage", 104, PAGE_HEIGHT - 25);
}

async function download(data) {
  if (!jsPDF) throw new Error("pdf_library_unavailable");
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4", compress: true });
  const logo = await logoDataUrl();

  doc.setFillColor(...CYAN);
  doc.rect(0, 0, 67, PAGE_HEIGHT, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(33);
  doc.text("FACTURE", 42, PAGE_HEIGHT / 2, { angle: 90, align: "center" });

  doc.setTextColor(...CYAN);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(23);
  doc.text(wrap(doc, data.issuer, 340), 104, 70);
  doc.setTextColor(...INK);
  doc.setFontSize(11);
  if (data.issuerAddress) drawWrapped(doc, data.issuerAddress, 104, 95, 335, 14);
  doc.addImage(logo, "PNG", 476, 32, 70, 70, undefined, "FAST");

  doc.setDrawColor(15, 25, 33);
  doc.setLineWidth(1.5);
  doc.line(104, 137, 566, 137);
  doc.setTextColor(...CYAN);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(12);
  doc.text("Facturé à", 104, 176);
  doc.text("Envoyé à", 252, 176);
  doc.setTextColor(...INK);
  doc.setFontSize(13);
  doc.setFont("helvetica", "bold");
  drawWrapped(doc, data.billTo, 104, 198, 132, 16);
  doc.setFont("helvetica", "normal");
  drawWrapped(doc, data.sentTo?.trim() || data.billTo, 252, 198, 118, 16);
  let clientY = 218;
  if (data.clientAddress) clientY = drawWrapped(doc, data.clientAddress, 104, clientY, 132, 13);

  const rightLabelX = 428;
  const rightValueX = 566;
  doc.setFontSize(10.5);
  const dateRows = [
    ["Date", data.issueDate],
    ["Commande n°", data.invoiceNumber],
    ["Échéance", data.dueDate],
  ];
  dateRows.forEach(([label, value], index) => {
    const y = 176 + index * 29;
    doc.setTextColor(...CYAN);
    doc.text(label, rightLabelX, y, { align: "right" });
    doc.setTextColor(...INK);
    doc.text(index === 1 ? String(value).slice(0, 27) : new Intl.DateTimeFormat("fr-FR").format(new Date(`${value}T12:00:00`)), rightValueX, y, { align: "right" });
  });

  let y = drawTableHeader(doc, Math.max(270, clientY + 30));
  let rowIndex = 0;
  for (const line of data.lines) {
    const descriptionLines = wrap(doc, line.description, 190);
    const rowHeight = Math.max(38, descriptionLines.length * 12 + 18);
    if (y + rowHeight > 650) {
      doc.addPage();
      y = 66;
      rowIndex = 0;
      y = drawTableHeader(doc, y);
    }
    if (rowIndex % 2 === 0) {
      doc.setFillColor(246, 248, 250);
      doc.rect(104, y, 462, rowHeight, "F");
    }
    doc.setDrawColor(225, 231, 235);
    doc.setLineWidth(0.5);
    doc.line(104, y + rowHeight, 566, y + rowHeight);
    doc.setTextColor(...INK);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10.5);
    doc.text(String(line.quantity), 128, y + 23, { align: "center" });
    doc.text(descriptionLines, 170, y + 22);
    doc.text(`${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(line.price)} $`, 435, y + 23, { align: "right" });
    doc.setFont("helvetica", "bold");
    doc.text(`${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(line.amount)} $`, 558, y + 23, { align: "right" });
    y += rowHeight;
    rowIndex++;
  }

  let totalsY = y + 32;
  if (totalsY > 645) {
    doc.addPage();
    totalsY = 90;
  }
  const formatMoney = (value) => `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(value)} $`;
  const totals = [
    ["Total HT", formatMoney(data.subtotal)],
    [`TVA (${data.vatRate} %)`, formatMoney(data.vatAmount)],
    ["Total", formatMoney(data.total)],
  ];
  doc.setTextColor(...INK);
  doc.setFontSize(11);
  totals.forEach(([label, value], index) => {
    const rowY = totalsY + index * 26;
    doc.setFont("helvetica", index === 2 ? "bold" : "normal");
    doc.text(label, 470, rowY, { align: "right" });
    doc.text(value, 566, rowY, { align: "right" });
  });
  drawFooter(doc, data, totalsY + 100);

  const fileName = `${safeFileName(data.invoiceNumber)}-${safeFileName(data.billTo)}.pdf`;
  doc.save(fileName);
}

window.HarmonyInvoicePdf = Object.freeze({ download });
