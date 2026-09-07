// Generacion del PDF del reporte de ventas.
//
// jsPDF pesa unos 350 KB, asi que se carga con import() dinamico: solo lo
// descarga quien toca "Descargar PDF", y no lastra el arranque de una pantalla
// que se abre en cada turno.
//
// Se dibuja el PDF con texto y tablas en vez de fotografiar la pantalla: el
// texto queda nitido a cualquier zoom, se puede buscar y copiar, y el archivo
// pesa unas decimas de lo que pesaria una imagen.
//
// Existe ademas por una razon practica: si la caja abre el sistema con
// --kiosk-printing (para que los tickets salgan sin dialogo), window.print()
// manda el reporte directo a la termica de 80 mm. Este boton es la unica forma
// de obtener el reporte en A4.

import { formatearDinero } from './formato.js';

const MARGEN = 14;

export async function descargarReportePdf({ titulo, rango, negocio, totales, dias, productos, cajeros }) {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);

  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const ancho = pdf.internal.pageSize.getWidth();
  let y = MARGEN;

  // --- encabezado ---
  pdf.setFont('helvetica', 'bold').setFontSize(16);
  pdf.text(negocio, MARGEN, y);

  pdf.setFont('helvetica', 'normal').setFontSize(9).setTextColor(110);
  pdf.text(`Generado ${new Date().toLocaleString('es-HN')}`, ancho - MARGEN, y, { align: 'right' });

  y += 8;
  pdf.setFont('helvetica', 'bold').setFontSize(13).setTextColor(0);
  pdf.text(titulo, MARGEN, y);

  y += 5.5;
  pdf.setFont('helvetica', 'normal').setFontSize(10).setTextColor(90);
  pdf.text(rango, MARGEN, y);

  y += 4;
  pdf.setDrawColor(200).setLineWidth(0.4);
  pdf.line(MARGEN, y, ancho - MARGEN, y);
  y += 8;

  // --- cifras principales ---
  pdf.setTextColor(0);
  const cifras = [
    ['Vendido', formatearDinero(totales.total)],
    ['Tickets', String(totales.tickets)],
    ['Ticket promedio', formatearDinero(totales.promedio)],
    ['Articulos', String(totales.articulos)],
    ['ISV incluido', formatearDinero(totales.impuesto)],
  ];

  const anchoCol = (ancho - MARGEN * 2) / cifras.length;
  cifras.forEach(([etiqueta, valor], i) => {
    const x = MARGEN + anchoCol * i;
    pdf.setFont('helvetica', 'normal').setFontSize(8).setTextColor(110);
    pdf.text(etiqueta, x, y);
    pdf.setFont('helvetica', 'bold').setFontSize(12).setTextColor(0);
    pdf.text(valor, x, y + 6);
  });
  y += 14;

  const estiloTabla = {
    startY: y,
    theme: 'grid',
    styles: { fontSize: 9, cellPadding: 2, lineColor: [215, 215, 215], lineWidth: 0.2 },
    headStyles: { fillColor: [22, 121, 74], textColor: 255, fontStyle: 'bold', fontSize: 8.5 },
    alternateRowStyles: { fillColor: [248, 250, 249] },
    margin: { left: MARGEN, right: MARGEN },
  };

  // --- ventas por dia ---
  if (dias?.length > 1) {
    autoTable(pdf, {
      ...estiloTabla,
      head: [['Dia', 'Tickets', 'Vendido']],
      body: dias.map((d) => [
        d.fecha.toLocaleDateString('es-HN', { weekday: 'short', day: '2-digit', month: 'short' }),
        d.tickets || '—',
        d.total ? formatearDinero(d.total) : '—',
      ]),
      columnStyles: { 1: { halign: 'right', cellWidth: 24 }, 2: { halign: 'right', cellWidth: 34 } },
    });
    y = pdf.lastAutoTable.finalY + 8;
  }

  // --- productos ---
  if (productos?.length) {
    autoTable(pdf, {
      ...estiloTabla,
      startY: y,
      head: [['Producto mas vendido', 'Codigo', 'Unid.', 'Importe']],
      body: productos.slice(0, 30).map((p) => [
        p.nombre, p.codigoBarras, String(p.cantidad), formatearDinero(p.total),
      ]),
      columnStyles: {
        1: { cellWidth: 32, fontSize: 8 },
        2: { halign: 'right', cellWidth: 16 },
        3: { halign: 'right', cellWidth: 30 },
      },
    });
    y = pdf.lastAutoTable.finalY + 8;
  }

  // --- cajeros ---
  if (cajeros?.length) {
    autoTable(pdf, {
      ...estiloTabla,
      startY: y,
      head: [['Cajero', 'Tickets', 'Importe']],
      body: cajeros.map((c) => [c.cajero, String(c.tickets), formatearDinero(c.total)]),
      columnStyles: { 1: { halign: 'right', cellWidth: 24 }, 2: { halign: 'right', cellWidth: 34 } },
    });
  }

  // --- pie con numeracion, util cuando el reporte se archiva impreso ---
  const paginas = pdf.internal.getNumberOfPages();
  for (let i = 1; i <= paginas; i++) {
    pdf.setPage(i);
    pdf.setFont('helvetica', 'normal').setFontSize(8).setTextColor(130);
    pdf.text(
      `Pagina ${i} de ${paginas}`,
      ancho / 2,
      pdf.internal.pageSize.getHeight() - 8,
      { align: 'center' }
    );
  }

  pdf.save(`${nombreArchivo(titulo, rango)}.pdf`);
}

function nombreArchivo(titulo, rango) {
  return `reporte-${titulo} ${rango}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 70);
}
