import { TestBed } from '@angular/core/testing';
import { NumeracionDocumentalComponent } from './numeracion-documental.component';
import {
  NumeracionDocumentalService,
  PanelNumeracion,
  previsualizarFormatoLocal,
} from './numeracion-documental.service';

const PANEL_MOCK: PanelNumeracion = {
  habilitado: false,
  regla_ejercicio: 'FECHA_EMISION_SERVIDOR',
  revision: 0,
  updated_at: '2026-12-19T20:00:00-05:00',
  fecha_lima: '2026-12-19',
  ultimo_rib_seq_observado: 8238,
  ejercicios: [2027],
  series: [
    {
      id: 1,
      ejercicio: 2027,
      serie: 'SOC',
      version: 1,
      alcance: 'SOCIO',
      prefijo: 'SOC',
      separador: '-',
      incluir_ejercicio: true,
      ancho_correlativo: 6,
      correlativo_inicial: 1,
      vigencia_desde: '2027-01-01',
      vigencia_hasta: null,
      estado: 'BORRADOR',
      politica_rectificacion: 'CONSERVAR_VINCULO',
      es_propuesta_referencial: true,
      motivo: 'Propuesta referencial inicial SOC-2027-000001 pendiente de aprobación administrativa.',
      ultimo_correlativo: 0,
      proximo_correlativo: 1,
      ejemplo_proximo: 'SOC-2027-000001',
      tiene_emisiones: false,
      created_at: '2026-12-19T20:00:00-05:00',
    },
    {
      id: 2,
      ejercicio: 2027,
      serie: 'INQ',
      version: 1,
      alcance: 'INQUILINO',
      prefijo: 'INQ',
      separador: '-',
      incluir_ejercicio: true,
      ancho_correlativo: 6,
      correlativo_inicial: 1,
      vigencia_desde: '2027-01-01',
      vigencia_hasta: null,
      estado: 'BORRADOR',
      politica_rectificacion: 'CONSERVAR_VINCULO',
      es_propuesta_referencial: true,
      motivo: 'Propuesta referencial inicial INQ-2027-000001 pendiente de aprobación administrativa.',
      ultimo_correlativo: 5,
      proximo_correlativo: 6,
      ejemplo_proximo: 'INQ-2027-000006',
      tiene_emisiones: true,
      created_at: '2026-12-19T20:00:00-05:00',
    },
  ],
  eventos: [],
};

describe('FIN-006 Numeración Documental', () => {
  let svcSpy: jasmine.SpyObj<NumeracionDocumentalService>;

  beforeEach(async () => {
    svcSpy = jasmine.createSpyObj<NumeracionDocumentalService>('NumeracionDocumentalService', [
      'obtenerPanel',
      'guardarSerie',
      'cambiarEstadoSerie',
      'toggleControl',
      'previsualizarServidor',
    ]);
    svcSpy.obtenerPanel.and.resolveTo(PANEL_MOCK);

    await TestBed.configureTestingModule({
      imports: [NumeracionDocumentalComponent],
      providers: [{ provide: NumeracionDocumentalService, useValue: svcSpy }],
    }).compileComponents();
  });

  it('previsualiza formato SOC-2027-000001 sin consumir correlativo', () => {
    const res = previsualizarFormatoLocal({
      prefijo: 'soc',
      separador: '-',
      incluir_ejercicio: true,
      ejercicio: 2027,
      ancho_correlativo: 6,
      correlativo_inicial: 1,
    });
    expect(res).toEqual({ ok: true, ejemplo: 'SOC-2027-000001', maximo: 999999 });
  });

  it('rechaza agotamiento de ancho documental sin truncar', () => {
    const res = previsualizarFormatoLocal({
      prefijo: 'SOC',
      separador: '-',
      incluir_ejercicio: true,
      ejercicio: 2027,
      ancho_correlativo: 6,
      correlativo_inicial: 1000000,
    });
    expect(res.ok).toBeFalse();
    if (!res.ok) {
      expect(res.error).toContain('Agotamiento de ancho documental');
    }
  });

  it('muestra estado deshabilitado por defecto y propuestas referenciales', async () => {
    const fixture = TestBed.createComponent(NumeracionDocumentalComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('DESHABILITADA (MODO RIB 2026)');
    expect(text).toContain('SOC-2027-000001');
    expect(text).toContain('Decisiones administrativas pendientes');
  });

  it('detecta series con emisiones para advertir bloqueo de correlativo', async () => {
    const fixture = TestBed.createComponent(NumeracionDocumentalComponent);
    const comp = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();

    expect(comp.serieSeleccionadaTieneEmisiones()).toBeFalse();
    comp.cargarEnFormulario(PANEL_MOCK.series[1]);
    expect(comp.serieSeleccionadaTieneEmisiones()).toBeTrue();
    expect(comp.formInicial()).toBe(6);
  });
});
