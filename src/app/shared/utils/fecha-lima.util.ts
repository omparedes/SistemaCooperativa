const LIMA_TZ = 'America/Lima';

const MESES_LARGOS = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

function partesEnLima(fecha: Date): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
} {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: LIMA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const map: Record<string, string> = {};
  for (const p of fmt.formatToParts(fecha)) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hourRaw = Number(map['hour'] ?? '0');
  return {
    year: Number(map['year']),
    month: Number(map['month']),
    day: Number(map['day']),
    hour: hourRaw === 24 ? 0 : hourRaw,
    minute: Number(map['minute'] ?? '0'),
  };
}

/** Devuelve la fecha civil actual en America/Lima como YYYY-MM-DD. */
export function hoyLimaISO(ahora: Date = new Date()): string {
  return fechaALimaISO(ahora);
}

/** Convierte un Date o string ISO a fecha civil YYYY-MM-DD en America/Lima. */
export function fechaALimaISO(valor: Date | string): string {
  const d = valor instanceof Date ? valor : new Date(valor);
  if (Number.isNaN(d.getTime())) return hoyLimaISO();
  const p = partesEnLima(d);
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/**
 * Serializa una fecha YYYY-MM-DD elegida por el usuario en hora de Lima (-05:00)
 * evitando desplazamiento de día en navegadores de otra zona horaria.
 * Si coincide con hoy en Lima, conserva la hora actual; si es otra fecha, usa mediodía Lima.
 */
export function construirFechaPagoLimaISO(fechaYYYYMMDD: string, ahora: Date = new Date()): string {
  const clean = fechaYYYYMMDD.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return ahora.toISOString();
  }
  if (clean === hoyLimaISO(ahora)) {
    return ahora.toISOString();
  }
  return new Date(`${clean}T12:00:00-05:00`).toISOString();
}

/** Formato largo en hora fija America/Lima (para recibos PDF A4). */
export function formatearFechaLargaLima(valor: Date | string): string {
  const d = valor instanceof Date ? valor : new Date(valor);
  const p = partesEnLima(d);
  const hh = String(p.hour).padStart(2, '0');
  const mm = String(p.minute).padStart(2, '0');
  return `${p.day} de ${MESES_LARGOS[p.month - 1]} de ${p.year} — ${hh}:${mm} hrs`;
}

/** Formato corto en hora fija America/Lima (para ticket térmico 80 mm). */
export function formatearFechaTicketLima(valor: Date | string): string {
  const d = valor instanceof Date ? valor : new Date(valor);
  const p = partesEnLima(d);
  const dd = String(p.day).padStart(2, '0');
  const mo = String(p.month).padStart(2, '0');
  const hh = String(p.hour).padStart(2, '0');
  const mm = String(p.minute).padStart(2, '0');
  return `${dd}/${mo}/${p.year}  ${hh}:${mm} hrs`;
}
