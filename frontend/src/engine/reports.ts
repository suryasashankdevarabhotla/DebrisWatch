/**
 * Self-contained client-side Report & Analytics exporter supporting PDF 1.4, CSV, JSON, and GeoJSON.
 * Every export embeds timestamps, data sources, model versions, assumptions, and uncertainty limits.
 */

export type ExportFormat = "pdf" | "csv" | "json" | "geojson";

export type ReportKind =
  | "satellite"
  | "global_screening"
  | "uncertainty"
  | "avoidance"
  | "incident"
  | "launch"
  | "reentry_simulation"
  | "fragment_survival"
  | "geographic_exposure"
  | "recovery_search"
  | "imagery_analysis"
  | "conversation_summary"
  | "emergency_investigation"
  | "camera_diagnostics";

export interface ReportMetadata {
  generatedUtc: string;
  source: string;
  modelVersion: string;
  classification: string;
  assumptions: string[];
  limitations: string[];
}

export interface ReportPayload {
  kind: ReportKind;
  title: string;
  summaryRows: Array<{ label: string; value: string }>;
  tableHeaders?: string[];
  tableRows?: Array<Array<string | number | null>>;
  rawObject: unknown;
  geojson?: { type: "FeatureCollection"; features: Array<Record<string, unknown>> } | null;
}

function toAsciiPdfSafe(input: string): string {
  return input
    .replace(/°/g, " deg")
    .replace(/σ/g, "-sigma")
    .replace(/Δ/g, "Delta-")
    .replace(/×/g, "x")
    .replace(/·/g, " - ")
    .replace(/[—–]/g, "-")
    .replace(/₹/g, "INR ")
    .replace(/[^\x20-\x7e]/g, "?");
}

function escapePdfLiteral(str: string): string {
  return toAsciiPdfSafe(str)
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function wrapText(text: string, maxChars = 84): string[] {
  const clean = toAsciiPdfSafe(text).replace(/\r?\n/g, " ");
  if (clean.length <= maxChars) return [clean];
  const out: string[] = [];
  let remaining = clean;
  while (remaining.length > maxChars) {
    let split = remaining.lastIndexOf(" ", maxChars);
    if (split < Math.floor(maxChars * 0.45)) split = maxChars;
    out.push(remaining.slice(0, split).trimEnd());
    remaining = remaining.slice(split).trimStart();
  }
  if (remaining) out.push(remaining);
  return out;
}

/**
 * Generate a valid multi-page PDF 1.4 binary document without external PDF libraries.
 */
export function buildPdfDocumentBytes(payload: ReportPayload, meta: ReportMetadata): Uint8Array {
  const lines: Array<{ text: string; bold?: boolean; size?: number }> = [
    { text: `DEBRISWATCH CIVILIAN ORBITAL SAFETY REPORT`, bold: true, size: 13 },
    { text: payload.title, bold: true, size: 11 },
    { text: `Classification: ${meta.classification}   |   Generated: ${meta.generatedUtc}`, size: 9 },
    { text: `Source: ${meta.source}   |   Model: ${meta.modelVersion}`, size: 9 },
    { text: "-".repeat(86), size: 9 },
    { text: "KEY METRICS & FINDINGS", bold: true, size: 10 },
  ];

  for (const row of payload.summaryRows) {
    const wrapped = wrapText(`${row.label}: ${row.value}`, 84);
    for (const ln of wrapped) lines.push({ text: ln, size: 9.5 });
  }

  if (payload.tableHeaders && payload.tableRows && payload.tableRows.length > 0) {
    lines.push({ text: "", size: 8 });
    lines.push({ text: "DETAILED RECORDS", bold: true, size: 10 });
    lines.push({ text: payload.tableHeaders.join(" | ").slice(0, 88), bold: true, size: 8.5 });
    for (const r of payload.tableRows.slice(0, 45)) {
      const formatted = r.map((v) => (v == null ? "-" : String(v))).join(" | ");
      for (const ln of wrapText(formatted, 88)) {
        lines.push({ text: ln, size: 8.5 });
      }
    }
  }

  lines.push({ text: "", size: 8 });
  lines.push({ text: "ASSUMPTIONS & METHODOLOGY", bold: true, size: 10 });
  for (const a of meta.assumptions) {
    for (const ln of wrapText(`* ${a}`, 84)) lines.push({ text: ln, size: 9 });
  }

  lines.push({ text: "", size: 8 });
  lines.push({ text: "UNCERTAINTY LIMITATIONS & SAFETY NOTICE", bold: true, size: 10 });
  for (const l of meta.limitations) {
    for (const ln of wrapText(`* ${l}`, 84)) lines.push({ text: ln, size: 9 });
  }

  // Split into A4 portrait pages (approx 46 lines per page)
  const linesPerPage = 46;
  const pages: Array<typeof lines> = [];
  for (let i = 0; i < lines.length; i += linesPerPage) {
    pages.push(lines.slice(i, i + linesPerPage));
  }
  if (pages.length === 0) pages.push([{ text: "No report data.", size: 10 }]);

  // Build PDF objects:
  // 1: Catalog, 2: Pages, 3: Font Helvetica, 4: Font Helvetica-Bold, then pairs of (Page, Content)
  const objects: string[] = [];
  const pageCount = pages.length;
  const pageObjIds = pages.map((_, idx) => 5 + idx * 2);

  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageCount} >>\nendobj\n`);
  objects.push(`3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);
  objects.push(`4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n`);

  pages.forEach((pgLines, idx) => {
    const pageId = 5 + idx * 2;
    const contentId = pageId + 1;
    let stream = "BT\n";
    let y = 795;
    for (const item of pgLines) {
      const font = item.bold ? "/F2" : "/F1";
      const sz = item.size ?? 9.5;
      stream += `${font} ${sz} Tf 1 0 0 1 42 ${y} Tm (${escapePdfLiteral(item.text)}) Tj\n`;
      y -= Math.max(12, Math.round(sz * 1.48));
    }
    stream += `BT /F1 8 Tf 1 0 0 1 42 28 Tm (DebrisWatch Civilian Safety Report - Page ${idx + 1} of ${pageCount}) Tj ET\n`;
    stream += "ET\n";
    const fixedStream = stream.replace("BT /F1 8 Tf", "ET\nBT /F1 8 Tf").replace(/\nET\n$/, "");

    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    );
    objects.push(
      `${contentId} 0 obj\n<< /Length ${fixedStream.length} >>\nstream\n${fixedStream}\nendstream\nendobj\n`
    );
  });

  const encoder = new TextEncoder();
  const chunks: string[] = ["%PDF-1.4\n%\x25\x25DW\n"];
  const offsets: number[] = [0];
  let byteCursor = encoder.encode(chunks[0]).length;

  for (const objStr of objects) {
    offsets.push(byteCursor);
    chunks.push(objStr);
    byteCursor += encoder.encode(objStr).length;
  }

  const xrefStart = byteCursor;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(xref);

  return encoder.encode(chunks.join(""));
}

export function buildCsvReport(payload: ReportPayload, meta: ReportMetadata): string {
  const esc = (v: unknown): string => {
    const s = v == null ? "" : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines: string[] = [
    `# DebrisWatch Report,${esc(payload.title)}`,
    `# Classification,${esc(meta.classification)}`,
    `# Generated UTC,${esc(meta.generatedUtc)}`,
    `# Source,${esc(meta.source)}`,
    `# Model Version,${esc(meta.modelVersion)}`,
    `# Assumptions,${esc(meta.assumptions.join("; "))}`,
    `# Limitations,${esc(meta.limitations.join("; "))}`,
    "",
    "Section,Metric/Field,Value",
  ];
  for (const row of payload.summaryRows) {
    lines.push(["Summary", esc(row.label), esc(row.value)].join(","));
  }
  if (payload.tableHeaders && payload.tableRows && payload.tableRows.length > 0) {
    lines.push("");
    lines.push(payload.tableHeaders.map(esc).join(","));
    for (const r of payload.tableRows) {
      lines.push(r.map(esc).join(","));
    }
  }
  return lines.join("\n");
}

export function buildJsonReport(payload: ReportPayload, meta: ReportMetadata): string {
  return JSON.stringify(
    {
      schema_version: "1.0.0",
      report_kind: payload.kind,
      title: payload.title,
      metadata: meta,
      summary: payload.summaryRows,
      data: payload.rawObject,
    },
    null,
    2
  );
}

export function buildGeoJsonReport(payload: ReportPayload, meta: ReportMetadata): string {
  if (payload.geojson) {
    return JSON.stringify(
      {
        ...payload.geojson,
        metadata: meta,
      },
      null,
      2
    );
  }
  return JSON.stringify(
    {
      type: "FeatureCollection",
      metadata: meta,
      properties: {
        title: payload.title,
        notice: "Non-spatial report exported as GeoJSON metadata envelope.",
        summary: payload.summaryRows,
      },
      features: [],
    },
    null,
    2
  );
}

export function downloadReportFile(
  filenameBase: string,
  format: ExportFormat,
  payload: ReportPayload,
  meta: ReportMetadata
): { filename: string; bytes: number } {
  const safeBase = filenameBase.replace(/[^a-zA-Z0-9_-]+/g, "_");
  let blob: Blob;
  let ext = format;
  if (format === "pdf") {
    const bytes = buildPdfDocumentBytes(payload, meta);
    blob = new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" });
  } else if (format === "csv") {
    blob = new Blob([buildCsvReport(payload, meta)], { type: "text/csv;charset=utf-8" });
  } else if (format === "geojson") {
    ext = "geojson";
    blob = new Blob([buildGeoJsonReport(payload, meta)], { type: "application/geo+json;charset=utf-8" });
  } else {
    blob = new Blob([buildJsonReport(payload, meta)], { type: "application/json;charset=utf-8" });
  }

  const filename = `${safeBase}.${ext}`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return { filename, bytes: blob.size };
}
