import { TalonarioHistorico } from './recibos-historicos.model';

export interface MesAuditoria {
  numero: number;
  nombre: string;
  slug: string;
}

export interface TipoTalonarioOpcion {
  valor: 'socio' | 'inquilino' | 'mixto';
  etiqueta: string;
  serie: 'SOC' | 'INQ' | 'MIX';
}

export interface FolioNormalizado {
  numero: number | null;
  textoOriginal: string;
  longitudCeros: number;
}

export interface ResumenTalonarioSimplificado {
  nombreVisible: string;
  codigoSugerido: string;
  serieInterna: string;
  ambitoInterno: string;
  rangoFormateado: string | null;
  capacidadRango: number | null;
}

export interface ValidacionTalonarioResultado {
  valido: boolean;
  erroresPorCampo: Record<string, string>;
  primerMensajeError: string | null;
}

export interface AdvertenciaSolapamientoTalonario {
  nivel: 'error' | 'advertencia';
  mensaje: string;
  talonarioCodigo: string;
  activo: boolean;
}

/**
 * R1-C2 (preventivo frontend, no sustituye integridad global en BD):
 * Detecta solapamientos o reutilización de rangos contra talonarios activos e inactivos
 * sin inducir al operador a crear series artificiales.
 */
export function detectarAdvertenciasSolapamientoTalonario(params: {
  editandoId: number | null;
  tipo: string;
  serie: string;
  folioDesdeTexto: string;
  folioHastaTexto: string;
  talonariosExistentes: TalonarioHistorico[];
}): AdvertenciaSolapamientoTalonario[] {
  const desdeNorm = normalizarFolioInput(params.folioDesdeTexto);
  const hastaNorm = normalizarFolioInput(params.folioHastaTexto);
  if (desdeNorm.numero === null || hastaNorm.numero === null || hastaNorm.numero < desdeNorm.numero) {
    return [];
  }
  const serieNorm = params.serie.trim().toUpperCase();
  const otros = params.talonariosExistentes.filter(t => t.id !== params.editandoId);
  const advertencias: AdvertenciaSolapamientoTalonario[] = [];

  for (const t of otros) {
    if (t.rango_desde === null || t.rango_hasta === null) continue;
    const solapa = !(hastaNorm.numero < t.rango_desde || desdeNorm.numero > t.rango_hasta);
    if (!solapa) continue;

    const rangoTxt = formatearRangoFolios(t.rango_desde, t.rango_hasta) ?? `${t.rango_desde}–${t.rango_hasta}`;
    const mismaSerie = serieNorm && t.serie.trim().toUpperCase() === serieNorm;
    const tipoCompat = tiposCompatiblesSolapamiento(t.tipo_pagador_objetivo, params.tipo);

    if (mismaSerie && tipoCompat && t.activo) {
      advertencias.push({
        nivel: 'error',
        talonarioCodigo: t.codigo_talonario,
        activo: true,
        mensaje: `Rango superpuesto con el talonario activo "${t.codigo_talonario}" (${rangoTxt}). No cree una serie artificial para eludir la superposición.`,
      });
    } else if (mismaSerie && tipoCompat && !t.activo) {
      advertencias.push({
        nivel: 'advertencia',
        talonarioCodigo: t.codigo_talonario,
        activo: false,
        mensaje: `Advertencia preventiva: el rango coincide con el talonario inactivo "${t.codigo_talonario}" (${rangoTxt}). Verifique que no existan folios ya digitalizados; no cree una serie artificial para eludirlo.`,
      });
    } else if (!mismaSerie && tipoCompat) {
      advertencias.push({
        nivel: 'advertencia',
        talonarioCodigo: t.codigo_talonario,
        activo: t.activo,
        mensaje: `Advertencia preventiva: el rango numérico coincide con "${t.codigo_talonario}" (serie ${t.serie}, ${rangoTxt}). Verifique la numeración física antes de guardar.`,
      });
    }
  }
  return advertencias;
}

export const MESES_AUDITORIA: ReadonlyArray<MesAuditoria> = [
  { numero: 1, nombre: 'Enero', slug: 'ENERO' },
  { numero: 2, nombre: 'Febrero', slug: 'FEBRERO' },
  { numero: 3, nombre: 'Marzo', slug: 'MARZO' },
  { numero: 4, nombre: 'Abril', slug: 'ABRIL' },
  { numero: 5, nombre: 'Mayo', slug: 'MAYO' },
  { numero: 6, nombre: 'Junio', slug: 'JUNIO' },
  { numero: 7, nombre: 'Julio', slug: 'JULIO' },
  { numero: 8, nombre: 'Agosto', slug: 'AGOSTO' },
  { numero: 9, nombre: 'Setiembre', slug: 'SETIEMBRE' },
  { numero: 10, nombre: 'Octubre', slug: 'OCTUBRE' },
  { numero: 11, nombre: 'Noviembre', slug: 'NOVIEMBRE' },
  { numero: 12, nombre: 'Diciembre', slug: 'DICIEMBRE' },
];

export const TIPOS_TALONARIO_SIMPLIFICADO: ReadonlyArray<TipoTalonarioOpcion> = [
  { valor: 'socio', etiqueta: 'Socios', serie: 'SOC' },
  { valor: 'inquilino', etiqueta: 'Inquilinos', serie: 'INQ' },
  { valor: 'mixto', etiqueta: 'Mixto', serie: 'MIX' },
];

export function obtenerMesAuditoria(numero: number | null): MesAuditoria | null {
  if (!numero) return null;
  return MESES_AUDITORIA.find(m => m.numero === numero) ?? null;
}

export function etiquetaTipoTalonario(tipo: string): string {
  switch ((tipo || '').toLowerCase()) {
    case 'socio':
      return 'Socios';
    case 'inquilino':
      return 'Inquilinos';
    case 'mixto':
      return 'Mixto';
    case 'tercero':
      return 'Terceros';
    default:
      return tipo || 'Mixto';
  }
}

export function derivarSerieInterna(tipo: string): string {
  switch ((tipo || '').toLowerCase()) {
    case 'socio':
      return 'SOC';
    case 'inquilino':
      return 'INQ';
    case 'tercero':
      return 'TER';
    default:
      return 'MIX';
  }
}

export function derivarAmbitoInterno(anio: number): string {
  return String(anio);
}

export function normalizarFolioInput(valor: string | number | null | undefined): FolioNormalizado {
  const textoOriginal = valor === null || valor === undefined ? '' : String(valor).trim();
  if (!textoOriginal) {
    return { numero: null, textoOriginal: '', longitudCeros: 6 };
  }
  if (!/^\d+$/.test(textoOriginal)) {
    return { numero: null, textoOriginal, longitudCeros: Math.max(textoOriginal.length, 6) };
  }
  const numero = Number(textoOriginal);
  if (!Number.isSafeInteger(numero) || numero <= 0) {
    return { numero: null, textoOriginal, longitudCeros: Math.max(textoOriginal.length, 6) };
  }
  return {
    numero,
    textoOriginal,
    longitudCeros: Math.max(textoOriginal.length, 1),
  };
}

export function calcularCapacidadRango(desde: number | null, hasta: number | null): number | null {
  if (desde === null || hasta === null) return null;
  if (!Number.isInteger(desde) || !Number.isInteger(hasta)) return null;
  if (desde <= 0 || hasta <= 0 || hasta < desde) return null;
  return hasta - desde + 1;
}

export function formatearNumeroFolio(numero: number | null, anchoMinimo = 6): string {
  if (numero === null || !Number.isFinite(numero)) return '';
  return String(Math.trunc(numero)).padStart(Math.max(anchoMinimo, 1), '0');
}

export function formatearRangoFolios(
  desde: number | null,
  hasta: number | null,
  anchoMinimo = 6,
): string | null {
  if (desde === null || hasta === null) return null;
  const ancho = Math.max(anchoMinimo, String(desde).length, String(hasta).length);
  return `${formatearNumeroFolio(desde, ancho)}–${formatearNumeroFolio(hasta, ancho)}`;
}

/**
 * Genera un código interno determinístico evitando colisiones contra los códigos ya registrados.
 * Ej.: SOC-ENERO-2026 -> SOC-ENERO-2026-2 -> SOC-ENERO-2026-3.
 */
export function generarCodigoTalonarioSugerido(
  tipo: string,
  mes: number,
  anio: number,
  codigosExistentes: string[],
): string {
  const serie = derivarSerieInterna(tipo);
  const mesInfo = obtenerMesAuditoria(mes);
  const slugMes = mesInfo ? mesInfo.slug : 'ANUAL';
  const base = `${serie}-${slugMes}-${anio}`;

  const usados = new Set(codigosExistentes.map(c => (c || '').trim().toUpperCase()));
  if (!usados.has(base)) {
    return base;
  }
  let sufijo = 2;
  while (usados.has(`${base}-${sufijo}`)) {
    sufijo++;
  }
  return `${base}-${sufijo}`;
}

export function construirResumenTalonario(params: {
  tipo: string;
  mes: number;
  anio: number;
  folioDesdeTexto: string;
  folioHastaTexto: string;
  codigosExistentes: string[];
  codigoPersonalizado?: string;
  seriePersonalizada?: string;
  ambitoPersonalizado?: string;
}): ResumenTalonarioSimplificado {
  const mesInfo = obtenerMesAuditoria(params.mes);
  const nombreMes = mesInfo ? mesInfo.nombre : `Mes ${params.mes}`;
  const tipoEtiqueta = etiquetaTipoTalonario(params.tipo);
  const nombreVisible = `${tipoEtiqueta} — ${nombreMes} ${params.anio}`;

  const desdeNorm = normalizarFolioInput(params.folioDesdeTexto);
  const hastaNorm = normalizarFolioInput(params.folioHastaTexto);
  const ancho = Math.max(
    desdeNorm.textoOriginal.length || 0,
    hastaNorm.textoOriginal.length || 0,
    6,
  );
  const capacidadRango = calcularCapacidadRango(desdeNorm.numero, hastaNorm.numero);
  const rangoFormateado =
    desdeNorm.numero !== null && hastaNorm.numero !== null && capacidadRango !== null
      ? formatearRangoFolios(desdeNorm.numero, hastaNorm.numero, ancho)
      : null;

  const codigoDerivado = generarCodigoTalonarioSugerido(
    params.tipo,
    params.mes,
    params.anio,
    params.codigosExistentes,
  );
  const codigoSugerido = (params.codigoPersonalizado ?? '').trim().toUpperCase() || codigoDerivado;
  const serieInterna = (params.seriePersonalizada ?? '').trim().toUpperCase() || derivarSerieInterna(params.tipo);
  const ambitoInterno = (params.ambitoPersonalizado ?? '').trim().toUpperCase() || derivarAmbitoInterno(params.anio);

  return {
    nombreVisible,
    codigoSugerido,
    serieInterna,
    ambitoInterno,
    rangoFormateado,
    capacidadRango,
  };
}

export function calcularRangoFechasMes(
  anio: number,
  mes: number | null,
): { desde: string; hasta: string } {
  const a = Number.isInteger(anio) && anio >= 2000 ? anio : 2026;
  if (!mes || mes < 1 || mes > 12) {
    return { desde: `${a}-01-01`, hasta: `${a}-12-31` };
  }
  const mm = String(mes).padStart(2, '0');
  const ultimoDia = new Date(a, mes, 0).getDate();
  return {
    desde: `${a}-${mm}-01`,
    hasta: `${a}-${mm}-${String(ultimoDia).padStart(2, '0')}`,
  };
}

export function inferirMesDeTalonario(t: Pick<TalonarioHistorico, 'codigo_talonario'>): number | null {
  const cod = (t.codigo_talonario || '').toUpperCase();
  for (const m of MESES_AUDITORIA) {
    if (cod.includes(m.slug)) return m.numero;
  }
  if (cod.includes('SEPTIEMBRE')) return 9;
  return null;
}

export function formatearNombreTalonarioAmigable(
  t: Pick<TalonarioHistorico, 'codigo_talonario' | 'tipo_pagador_objetivo' | 'ambito_numeracion'>,
): string {
  const mesNum = inferirMesDeTalonario(t);
  const mesInfo = obtenerMesAuditoria(mesNum);
  const tipo = etiquetaTipoTalonario(t.tipo_pagador_objetivo);
  if (mesInfo) {
    return `${tipo} — ${mesInfo.nombre} ${t.ambito_numeracion || ''}`.trim();
  }
  return `${tipo} — ${t.codigo_talonario}`;
}

function tiposCompatiblesSolapamiento(a: string, b: string): boolean {
  const ta = (a || '').toLowerCase();
  const tb = (b || '').toLowerCase();
  return ta === tb || ta === 'mixto' || tb === 'mixto';
}

export function validarFormularioTalonario(params: {
  editandoId: number | null;
  mes: number;
  anio: number;
  tipo: string;
  folioDesdeTexto: string;
  folioHastaTexto: string;
  codigoTalonario: string;
  serie: string;
  ambito: string;
  fechaInicio: string;
  fechaCorte: string;
  activo: boolean;
  talonariosExistentes: TalonarioHistorico[];
}): ValidacionTalonarioResultado {
  const errores: Record<string, string> = {};
  const setErr = (campo: string, msg: string): void => {
    if (!errores[campo]) errores[campo] = msg;
  };

  if (params.editandoId === null) {
    if (!Number.isInteger(params.mes) || params.mes < 1 || params.mes > 12) {
      setErr('tal-mes', 'Seleccione un mes válido (enero a diciembre).');
    }
    if (!Number.isInteger(params.anio) || params.anio < 2020 || params.anio > 2035) {
      setErr('tal-anio', 'Ingrese un año válido entre 2020 y 2035.');
    }
  }

  const tiposPermitidos = new Set(['socio', 'inquilino', 'mixto', 'tercero']);
  if (!tiposPermitidos.has((params.tipo || '').toLowerCase())) {
    setErr('tal-tipo', 'Seleccione un tipo de talonario válido.');
  }

  const desdeTexto = params.folioDesdeTexto.trim();
  const hastaTexto = params.folioHastaTexto.trim();
  const desdeNorm = normalizarFolioInput(desdeTexto);
  const hastaNorm = normalizarFolioInput(hastaTexto);

  if (desdeTexto && desdeNorm.numero === null) {
    setErr('tal-desde', 'El primer número de recibo debe ser un entero positivo.');
  }
  if (hastaTexto && hastaNorm.numero === null) {
    setErr('tal-hasta', 'El último número de recibo debe ser un entero positivo.');
  }
  if (params.editandoId === null && (!desdeTexto || !hastaTexto)) {
    if (!desdeTexto) setErr('tal-desde', 'Ingrese el primer número de recibo del talonario.');
    if (!hastaTexto) setErr('tal-hasta', 'Ingrese el último número de recibo del talonario.');
  }
  if (desdeTexto && !hastaTexto) {
    setErr('tal-hasta', 'Debe indicar también el último número de recibo.');
  }
  if (!desdeTexto && hastaTexto) {
    setErr('tal-desde', 'Debe indicar también el primer número de recibo.');
  }
  if (desdeNorm.numero !== null && hastaNorm.numero !== null && hastaNorm.numero < desdeNorm.numero) {
    setErr('tal-hasta', 'El último número de recibo debe ser mayor o igual al primero.');
  }

  const codNorm = params.codigoTalonario.trim().toUpperCase();
  const serieNorm = params.serie.trim().toUpperCase();
  const ambitoNorm = params.ambito.trim().toUpperCase();
  if (codNorm.length < 2) {
    setErr('tal-codigo', 'El código interno del talonario debe tener al menos 2 caracteres.');
  }
  if (serieNorm.length < 1) {
    setErr('tal-serie', 'La serie interna es obligatoria.');
  }
  if (ambitoNorm.length < 2) {
    setErr('tal-ambito', 'El ámbito debe tener al menos 2 caracteres.');
  }

  const otros = params.talonariosExistentes.filter(t => t.id !== params.editandoId);
  if (codNorm && otros.some(t => t.codigo_talonario.trim().toUpperCase() === codNorm)) {
    setErr(
      'tal-codigo',
      `Ya existe un talonario con el código "${codNorm}". Use una identificación diferenciada en Configuración avanzada.`,
    );
  }

  if (params.activo && desdeNorm.numero !== null && hastaNorm.numero !== null && serieNorm) {
    const conflicto = otros.find(
      t =>
        t.activo &&
        t.serie.trim().toUpperCase() === serieNorm &&
        tiposCompatiblesSolapamiento(t.tipo_pagador_objetivo, params.tipo) &&
        t.rango_desde !== null &&
        t.rango_hasta !== null &&
        !(hastaNorm.numero! < t.rango_desde || desdeNorm.numero! > t.rango_hasta),
    );
    if (conflicto) {
      setErr(
        'tal-desde',
        `El rango se solapa con el talonario activo "${conflicto.codigo_talonario}" (${formatearRangoFolios(conflicto.rango_desde, conflicto.rango_hasta)}).`,
      );
    }
  }

  if (params.fechaCorte && params.fechaInicio && params.fechaCorte < params.fechaInicio) {
    setErr('tal-corte', 'La fecha de corte real no puede ser anterior al inicio autorizado.');
  }

  const mensajes = Object.values(errores);
  return {
    valido: mensajes.length === 0,
    erroresPorCampo: errores,
    primerMensajeError: mensajes.length > 0 ? mensajes[0] : null,
  };
}
