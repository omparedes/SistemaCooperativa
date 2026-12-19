/**
 * Traduce errores técnicos (Postgres/PostgREST/Supabase/red) a lenguaje humano.
 * Los RAISE EXCEPTION de los RPCs ya vienen en español y se respetan tal cual.
 */
const PATRONES: Array<{ re: RegExp; msg: string }> = [
  { re: /duplicate key|23505|already exists/i,
    msg: 'Este registro ya existe o la operación ya fue procesada. Actualice la pantalla para verificar.' },
  { re: /violates foreign key|23503/i,
    msg: 'Este registro está vinculado a otra información y no se puede modificar así.' },
  { re: /check constraint|23514|invalid input value/i,
    msg: 'Alguno de los datos ingresados no es válido. Revise los montos y campos.' },
  { re: /jwt|token.*expired|refresh_token/i,
    msg: 'Su sesión expiró. Por favor vuelva a iniciar sesión.' },
  { re: /permission denied|row-level security|42501|acceso denegado/i,
    msg: 'Su usuario no tiene permisos para realizar esta operación.' },
  { re: /statement timeout|57014|canceling statement due to statement timeout|timed?\s*out/i,
    msg: 'La consulta tardó demasiado tiempo. Acote el rango de fechas o use un filtro específico (RIB, pagador o puesto).' },
  { re: /failed to fetch|networkerror|load failed|err_connection|econnrefused/i,
    msg: 'No hay conexión con el servidor. Revise su internet e intente nuevamente.' },
  { re: /could not serialize|deadlock/i,
    msg: 'Otra persona está registrando una operación sobre los mismos datos. Espere un momento e intente de nuevo.' },
];

export type TipoErrorConsulta =
  | 'timeout'
  | 'error_conexion'
  | 'error_autorizacion'
  | 'error_servidor';

export function clasificarErrorConsulta(
  e: unknown,
  fallback = 'Ocurrió un error en el servidor al consultar.',
): { tipo: TipoErrorConsulta; mensaje: string } {
  const crudo = e instanceof Error ? e.message : String(e ?? '');
  const code = typeof e === 'object' && e !== null && 'code' in e
    ? String((e as { code?: unknown }).code ?? '')
    : '';

  if (code === '57014' || /statement timeout|57014|canceling statement due to statement timeout|timed?\s*out/i.test(crudo)) {
    return {
      tipo: 'timeout',
      mensaje: 'La consulta excedió el tiempo de espera del servidor. Acote el rango de fechas o busque por código RIB, pagador o puesto.',
    };
  }
  if (
    code === '42501'
    || /^PGRST30/i.test(code)
    || /permission denied|row-level security|42501|acceso denegado|jwt|token.*expired|refresh_token/i.test(crudo)
  ) {
    return {
      tipo: 'error_autorizacion',
      mensaje: mensajeAmigable(e, 'Su usuario no tiene permisos o su sesión expiró.'),
    };
  }
  if (/failed to fetch|networkerror|load failed|err_connection|econnrefused/i.test(crudo)) {
    return {
      tipo: 'error_conexion',
      mensaje: 'No hay conexión con el servidor. Revise su internet e intente nuevamente.',
    };
  }
  return {
    tipo: 'error_servidor',
    mensaje: mensajeAmigable(e, fallback),
  };
}

/** Heurística: los mensajes de los RPCs propios vienen en español legible. */
function pareceMensajePropio(msg: string): boolean {
  return (
    (/[áéíóúñ¿¡]/i.test(msg) || /\b(el|la|los|las|de|del|no|ya|debe|puede|saldo|monto|deuda|puesto|acceso)\b/i.test(msg)) &&
    !/constraint|violates|jsonb|syntax/i.test(msg)
  );
}

export function mensajeAmigable(e: unknown, fallback: string): string {
  if (e instanceof ErrorEscrituraCaja) return e.message;
  const crudo = e instanceof Error ? e.message : String(e ?? '');
  if (!crudo) return fallback;
  for (const p of PATRONES) {
    if (p.re.test(crudo)) return p.msg;
  }
  return pareceMensajePropio(crudo) ? crudo : fallback;
}

export class ErrorEscrituraCaja extends Error {
  constructor(message: string, readonly codigo: string, readonly tipo: 'concurrencia' | 'rechazo' | 'incierta') {
    super(message);
  }
}

export class EscrituraCajaIncierta extends ErrorEscrituraCaja {
  constructor(message: string) { super(message, '', 'incierta'); }
}

export function errorEscrituraCaja(
  error: { message: string; code?: string }, status?: number, conClaveReutilizable = false,
): ErrorEscrituraCaja {
  const codigo = error.code ?? '';
  if (codigo === '55P03' || codigo === '40001' || codigo === '40P01') {
    return new ErrorEscrituraCaja(
      'Otra operación está usando el efectivo. Este intento se rechazó. Actualice los datos y vuelva a intentarlo.',
      codigo, 'concurrencia');
  }
  if (codigo === '57014') {
    return new ErrorEscrituraCaja(
      'El servidor canceló este intento antes de completarlo. Actualice los datos y vuelva a intentarlo.',
      codigo, 'rechazo');
  }
  if (status === 0 || (status !== undefined && status >= 500 && !/^[0-9A-Z]{5}$/.test(codigo))
    || [502, 503, 504].includes(status ?? 0) || (!codigo && esEscrituraIncierta(error))) {
    return new EscrituraCajaIncierta(conClaveReutilizable
      ? 'No se confirmó la respuesta. Reintente la misma solicitud con su clave original.'
      : 'No se confirmó la respuesta. Verifique el historial antes de volver a enviar la operación.');
  }
  return new ErrorEscrituraCaja(error.message, codigo, 'rechazo');
}

export function esEscrituraIncierta(error: unknown): boolean {
  if (error instanceof ErrorEscrituraCaja) return error.tipo === 'incierta';
  const objeto = error as { message?: string } | null | undefined;
  return /failed to fetch|network|timed?s*out|timeout|abort|load failed|50[234]|err_/i.test(
    typeof error === 'string' ? error : objeto?.message ?? '');
}
