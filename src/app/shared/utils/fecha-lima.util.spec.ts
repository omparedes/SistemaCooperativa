import {
  construirFechaPagoLimaISO,
  fechaALimaISO,
  formatearFechaLargaLima,
  formatearFechaTicketLima,
  hoyLimaISO,
} from './fecha-lima.util';

describe('fecha-lima.util (B1.2 America/Lima sin desplazamiento de día)', () => {
  it('mantiene el mismo día civil en Lima a las 18:59, 19:00 y 23:59 (aunque UTC ya sea el día siguiente)', () => {
    const lima1859 = new Date('2026-12-17T18:59:00-05:00');
    const lima1900 = new Date('2026-12-17T19:00:00-05:00'); // 00:00 UTC del 18/12
    const lima2359 = new Date('2026-12-17T23:59:00-05:00'); // 04:59 UTC del 18/12
    const lima0000 = new Date('2026-12-18T00:00:00-05:00');

    expect(hoyLimaISO(lima1859)).toBe('2026-12-17');
    expect(hoyLimaISO(lima1900)).toBe('2026-12-17');
    expect(hoyLimaISO(lima2359)).toBe('2026-12-17');
    expect(hoyLimaISO(lima0000)).toBe('2026-12-18');
  });

  it('maneja correctamente el cambio de año en Lima (31 dic 23:30 Lima -> 01 ene UTC)', () => {
    const finAnioLima = new Date('2026-12-31T23:30:00-05:00'); // 2027-01-01T04:30:00Z
    expect(fechaALimaISO(finAnioLima)).toBe('2026-12-31');
    expect(formatearFechaTicketLima(finAnioLima)).toBe('31/12/2026  23:30 hrs');
    expect(formatearFechaLargaLima(finAnioLima)).toBe('31 de diciembre de 2026 — 23:30 hrs');
  });

  it('serializa fecha anterior a mediodía -05:00 sin desplazar de día en cualquier zona del navegador', () => {
    const iso = construirFechaPagoLimaISO('2026-12-10', new Date('2026-12-17T21:00:00-05:00'));
    expect(iso).toBe('2026-12-10T17:00:00.000Z');
    expect(fechaALimaISO(iso)).toBe('2026-12-10');
    expect(formatearFechaTicketLima(iso)).toBe('10/12/2026  12:00 hrs');
  });
});
