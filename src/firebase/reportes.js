// Aritmetica de periodos para los reportes.
//
// Los datos ya no se agregan aqui: los calcula `resumenes.js` sobre los
// resumenes diarios precalculados. Este modulo solo resuelve que rango de
// fechas abarca "el dia", "la semana" o "el mes" que se esta viendo.

export const PERIODOS = {
  dia: { etiqueta: 'Dia', dias: 1 },
  semana: { etiqueta: 'Semana', dias: 7 },
  mes: { etiqueta: 'Mes', dias: 30 },
};

const redondear = (valor) => Math.round((Number(valor) || 0) * 100) / 100;

function aMedianoche(fecha) {
  const copia = new Date(fecha);
  copia.setHours(0, 0, 0, 0);
  return copia;
}

/**
 * Limites del periodo que contiene a `referencia`.
 *
 * La semana arranca en lunes (convencion de semana laboral); el mes va del 1
 * al ultimo dia. `desplazamiento` mueve al periodo anterior (-1) o siguiente (1),
 * que es como se navega el reporte.
 */
export function rangoDe(periodo, referencia = new Date(), desplazamiento = 0) {
  const base = aMedianoche(referencia);

  if (periodo === 'dia') {
    base.setDate(base.getDate() + desplazamiento);
    const fin = new Date(base);
    fin.setDate(fin.getDate() + 1);
    return { desde: base, hasta: fin };
  }

  if (periodo === 'semana') {
    // getDay(): 0 = domingo. Se retrocede hasta el lunes de esa semana.
    const diaSemana = (base.getDay() + 6) % 7;
    base.setDate(base.getDate() - diaSemana + desplazamiento * 7);
    const fin = new Date(base);
    fin.setDate(fin.getDate() + 7);
    return { desde: base, hasta: fin };
  }

  const inicio = new Date(base.getFullYear(), base.getMonth() + desplazamiento, 1);
  const fin = new Date(inicio.getFullYear(), inicio.getMonth() + 1, 1);
  return { desde: inicio, hasta: fin };
}
