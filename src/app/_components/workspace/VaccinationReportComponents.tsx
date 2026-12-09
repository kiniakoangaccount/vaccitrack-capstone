import type { ReportData, ReportId } from "@/app/_features/workspace/workspace-types";

export function ReportSectionView({ report }: { report: ReportData }) {
  return (
    <section className="report-section">
      <div className="report-section-heading">
        <h3>{report.title}</h3>
        <p>{report.description}</p>
      </div>
      <div className="report-grid">
        {report.metrics.map((metric) => (
          <article key={metric.label}><strong>{metric.value}</strong><span>{metric.label}</span></article>
        ))}
      </div>
      {report.tables.map((table, tableIndex) => (
        <div className="report-table-block" key={`${report.id}-${table.title}`}>
          <h4>{table.title}</h4>
          <div className="table-wrap module-table report-data-table">
            <table>
              <thead><tr>{table.headers.map((header) => <th key={header}>{header}</th>)}</tr></thead>
              <tbody>
                {table.rows.map((row, rowIndex) => (
                  <tr key={`${report.id}-${tableIndex}-${rowIndex}`}>
                    {row.map((cell, cellIndex) => <td key={`${rowIndex}-${cellIndex}`}>{cell}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
            {table.rows.length === 0 && <div className="empty-state">{table.emptyMessage}</div>}
          </div>
        </div>
      ))}
    </section>
  );
}
export function ReportExportMenu({
  reports,
  selectedReportIds,
  onSelectedReportIdsChange,
  rangeInvalid,
  reportPeriod,
  onPrint,
}: {
  reports: ReportData[];
  selectedReportIds: ReportId[];
  onSelectedReportIdsChange: (reportIds: ReportId[]) => void;
  rangeInvalid: boolean;
  reportPeriod: string;
  onPrint: () => void;
}) {
  const selectedReports = reports.filter((report) => selectedReportIds.includes(report.id));
  const exportDisabled = selectedReports.length === 0 || (rangeInvalid && selectedReportIds.includes("vaccinations"));

  function exportReport(format: string) {
    if (!format || exportDisabled) return;
    if (format === "pdf") {
      onPrint();
      return;
    }
    if (format !== "word" && format !== "excel") return;

    const escapeHtml = (valueToEscape: string | number) => String(valueToEscape)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
    const isWord = format === "word";
    const reportHtml = selectedReports.map((report) => {
      const metrics = report.metrics.map((metric) => `<tr><th>${escapeHtml(metric.label)}</th><td>${escapeHtml(metric.value)}</td></tr>`).join("");
      const tables = report.tables.map((table) => {
        const headers = table.headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("");
        const columns = table.headers.map(() => "<col>").join("");
        const columnGroup = isWord ? "" : `<colgroup>${columns}</colgroup>`;
        const rows = table.rows.map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`).join("");
        const emptyRow = `<tr><td colspan="${table.headers.length}">${escapeHtml(table.emptyMessage)}</td></tr>`;
        return `<div class="table-block"><h3>${escapeHtml(table.title)}</h3><table>${columnGroup}<thead><tr>${headers}</tr></thead><tbody>${rows || emptyRow}</tbody></table></div>`;
      }).join("");
      const metricColumns = isWord ? "" : "<colgroup><col><col></colgroup>";
      return `<section class="report-section"><h2>${escapeHtml(report.title)}</h2><p class="description">${escapeHtml(report.description)}</p><table class="metrics">${metricColumns}<tbody>${metrics}</tbody></table>${tables}</section>`;
    }).join("");
    const title = selectedReports.length === 1 ? selectedReports[0].title : "Animal Health Reports";
    const generatedAt = new Date().toLocaleString();
    const period = selectedReportIds.includes("vaccinations") ? `<p><strong>Vaccination period:</strong> ${escapeHtml(reportPeriod)}</p>` : "";
    const html = `<!doctype html><html${isWord ? "" : ' class="excel-export"'}><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
      @page{size:A4 landscape;margin:14mm 12mm}
      *{box-sizing:border-box}
      body{margin:0;font:10pt/1.45 Arial,sans-serif;color:#0F172A;background:#F8FAFC}
      .report-header{display:flex;align-items:flex-start;justify-content:space-between;gap:24px;padding-bottom:16px;border-bottom:3px solid #0F766E}
      .brand{color:#0F766E;font-size:12pt;font-weight:700;letter-spacing:1px}
      .brand small{display:block;margin-top:4px;color:#475569;font-size:8pt;font-weight:400;letter-spacing:0}
      h1{margin:0;font-size:22pt;line-height:1.15}
      .report-meta{margin-top:8px;color:#475569;font-size:9pt}
      .report-meta p{margin:2px 0}
      .generated{color:#64748B;text-align:right;font-size:8pt;white-space:nowrap}
      .report-section{margin-top:22px;break-inside:auto;page-break-inside:auto}
      .report-section+.report-section{break-before:page;page-break-before:always}
      h2{margin:0 0 4px;color:#115E59;font-size:16pt}
      h3{margin:0 0 7px;color:#0F172A;font-size:11pt}
      .description{margin:0 0 10px;color:#475569}
      .metrics{width:auto;margin:10px 0 16px}
      .metrics th{width:180px;background:#CCFBF1}
      table{border-collapse:collapse;width:100%;margin:8px 0 18px;table-layout:auto;font-size:8pt}
      .excel-export col{mso-width-source:auto}
      .excel-export tr{mso-height-source:auto}
      .excel-export table{width:auto}
      .excel-export .metrics th{width:auto}
      thead{display:table-header-group}
      th,td{padding:5px 6px;border:1px solid #E2E8F0;text-align:left;vertical-align:top;overflow-wrap:anywhere}
      th{background:#F1F5F9;color:#0F172A;font-weight:700}
      tr{break-inside:avoid;page-break-inside:avoid}
      .table-block{break-inside:auto;page-break-inside:auto}
      .table-block h3{break-after:avoid;page-break-after:avoid}
      @media screen{body{max-width:1100px;margin:32px auto;padding:0 28px}.report-header{padding:24px;background:#CCFBF1}.report-section{padding:0 24px}}
    </style></head><body>
      <header class="report-header"><div class="brand">VACCITRACK<small>Barangay Estefania · Animal Health</small></div>
      <div><h1>${escapeHtml(title)}</h1><div class="report-meta"><p>Selected sections: ${escapeHtml(selectedReports.map((report) => report.title).join(", "))}</p>${period}</div></div>
      <div class="generated">Generated<br>${escapeHtml(generatedAt)}</div></header>
      ${reportHtml}
    </body></html>`;
    const blob = new Blob(["\ufeff", html], { type: isWord ? "application/msword;charset=utf-8" : "application/vnd.ms-excel;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `vaccitrack-${selectedReports.map((report) => report.id).join("-")}.${isWord ? "doc" : "xls"}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="report-export-controls no-print">
      <details className="report-export-picker">
        <summary>Reports to export ({selectedReports.length})</summary>
        <div className="report-export-options">
          <label>
            <input
              type="checkbox"
              checked={selectedReports.length === reports.length}
              onChange={(event) => onSelectedReportIdsChange(event.target.checked ? reports.map((report) => report.id) : [])}
            />
            All reports
          </label>
          {reports.map((report) => (
            <label key={report.id}>
              <input
                type="checkbox"
                checked={selectedReportIds.includes(report.id)}
                onChange={(event) => onSelectedReportIdsChange(
                  event.target.checked
                    ? [...selectedReportIds, report.id]
                    : selectedReportIds.filter((reportId) => reportId !== report.id),
                )}
              />
              {report.title}
            </label>
          ))}
        </div>
      </details>
      <select
        className="secondary-button report-export-select"
        aria-label="Export selected reports as"
        defaultValue=""
        disabled={exportDisabled}
        onChange={(event) => {
          exportReport(event.target.value);
          event.target.value = "";
        }}
      >
        <option value="" disabled>Export as</option>
        <option value="pdf">PDF</option>
        <option value="word">Word (.doc)</option>
        <option value="excel">Excel (.xls)</option>
      </select>
    </div>
  );
}
