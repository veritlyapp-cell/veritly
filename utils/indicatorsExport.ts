// Exportacion de la pantalla de Indicadores (solo web). Un mismo contenido para
// los dos formatos: una lista de tablas con titulo.
export type ReportTable = { title: string; header: string[]; rows: (string | number)[][] };

const fileName = (ext: string) => `Veritly_indicadores_${new Date().toISOString().slice(0, 10)}.${ext}`;

// Una hoja por tabla
export async function downloadExcel(tables: ReportTable[]) {
    const XLSX = await import('xlsx');
    const book = XLSX.utils.book_new();
    for (const t of tables) {
        const sheet = XLSX.utils.aoa_to_sheet([t.header, ...t.rows]);
        sheet['!cols'] = t.header.map((h, i) => ({
            wch: Math.min(60, Math.max(h.length, ...t.rows.map((r) => String(r[i] ?? '').length)) + 2),
        }));
        XLSX.utils.book_append_sheet(book, sheet, t.title.slice(0, 31));
    }
    XLSX.writeFile(book, fileName('xlsx'));
}

// Los titulos de vacante y los nombres los escribe cualquiera: van escapados
const escapeHtml = (v: unknown) =>
    String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

export function reportHtml(tables: ReportTable[]) {
    const body = tables.map((t) => `<h2>${escapeHtml(t.title)}</h2><table><thead><tr>${t.header.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${t.rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`).join('');
    return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${fileName('pdf')}</title><style>
body{font-family:system-ui,Segoe UI,Arial,sans-serif;color:#111827;margin:24px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:14px;margin:20px 0 6px;color:#4F46E5}
table{width:100%;border-collapse:collapse;font-size:11px}th,td{border:1px solid #e5e7eb;padding:5px 7px;text-align:left}
th{background:#f3f4f6}tr{break-inside:avoid}@page{margin:12mm}
</style></head><body><h1>Veritly · Indicadores de reclutamiento</h1>${body}</body></html>`;
}

// Abre el reporte y el dialogo de imprimir ("Guardar como PDF"). Debe llamarse
// directo desde el clic, o el navegador bloquea la ventana.
export function printPdf(tables: ReportTable[]): boolean {
    const win = window.open('', '_blank');
    if (!win) return false;
    win.document.write(reportHtml(tables));
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 300);
    return true;
}
