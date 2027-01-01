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
      prefijo: 'S27',
      separador: '-',
      incluir_ejercicio: false,
      ancho_correlativo: 4,
      correlativo_inicial: 1,
      vigencia_desde: '2027-01-01',
      vigencia_hasta: '2027-12-31',
      estado: 'BORRADOR',
      politica_rectificacion: 'CONSERVAR_VINCULO',
      es_propuesta_referencial: false,
      motivo: 'Serie Adenda 01 S27-0001 para socios.',
      ultimo_correlativo: 0,
      proximo_correlativo: 1,
      ejemplo_proximo: 'S27-0001',
      tiene_emisiones: false,
      created_at: '2026-12-31T18:00:00-05:00',
    },
    {
      id: 2,
      ejercicio: 2027,
      serie: 'INQ',
      version: 1,
      alcance: 'INQUILINO',
      prefijo: 'I27',
      separador: '-',
      incluir_ejercicio: false,
      ancho_correlativo: 4,
      correlativo_inicial: 1,
      vigencia_desde: '2027-01-01',
      vigencia_hasta: '2027-12-31',
      estado: 'BORRADOR',
      politica_rectificacion: 'CONSERVAR_VINCULO',
      es_propuesta_referencial: false,
      motivo: 'Serie Adenda 01 I27-0001 para inquilinos.',
      ultimo_correlativo: 5,
      proximo_correlativo: 6,
      ejemplo_proximo: 'I27-0006',
      tiene_emisiones: true,
      created_at: '2026-12-31T18:00:00-05:00',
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

  it('previsualiza formatos S27-0001 e I27-0001 sin consumir correlativo', () => {
    const resSocio = previsualizarFormatoLocal({
      prefijo: 's27',
      separador: '-',
      incluir_ejercicio: false,
      ejercicio: 2027,
      ancho_correlativo: 4,
      correlativo_inicial: 1,
    });
    expect(resSocio).toEqual({ ok: true, ejemplo: 'S27-0001', maximo: 999999999 });

    const resInq = previsualizarFormatoLocal({
      prefijo: 'i27',
      separador: '-',
      incluir_ejercicio: false,
      ejercicio: 2027,
      ancho_correlativo: 4,
      correlativo_inicial: 1,
    });
    expect(resInq).toEqual({ ok: true, ejemplo: 'I27-0001', maximo: 999999999 });
  });

  it('amplía naturalmente después de 9999 sin truncar ni reiniciar', () => {
    const res9999 = previsualizarFormatoLocal({
      prefijo: 'S27',
      separador: '-',
      incluir_ejercicio: false,
      ejercicio: 2027,
      ancho_correlativo: 4,
      correlativo_inicial: 9999,
    });
    const res10000 = previsualizarFormatoLocal({
      prefijo: 'S27',
      separador: '-',
      incluir_ejercicio: false,
      ejercicio: 2027,
      ancho_correlativo: 4,
      correlativo_inicial: 10000,
    });
    expect(res9999).toEqual({ ok: true, ejemplo: 'S27-9999', maximo: 999999999 });
    expect(res10000).toEqual({ ok: true, ejemplo: 'S27-10000', maximo: 999999999 });
  });

  it('rechaza agotamiento del techo absoluto de 9 dígitos sin truncar', () => {
    const res = previsualizarFormatoLocal({
      prefijo: 'S27',
      separador: '-',
      incluir_ejercicio: false,
      ejercicio: 2027,
      ancho_correlativo: 4,
      correlativo_inicial: 1000000000,
    });
    expect(res.ok).toBeFalse();
    if (!res.ok) {
      expect(res.error).toContain('Agotamiento de ancho documental');
    }
  });

  it('muestra estado deshabilitado por defecto, S27-0001/I27-0001 y excluye COMUN/MIXTO en el selector', async () => {
    const fixture = TestBed.createComponent(NumeracionDocumentalComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const text = el.textContent ?? '';
    expect(text).toContain('DESHABILITADA (MODO RIB 2026)');
    expect(text).toContain('S27-0001');
    expect(text).toContain('I27-0001');
    expect(text).toContain('Adenda Vinculante 01');

    const options = Array.from(el.querySelectorAll('select option')).map(o => o.textContent?.trim());
    expect(options).toContain('SOCIO');
    expect(options).toContain('INQUILINO');
    expect(options).not.toContain('COMUN');
    expect(options).not.toContain('MIXTO');
    expect(text).not.toContain('FECHA_PAGO');
    expect(text).toContain('FECHA_EMISION_SERVIDOR');
  });

  it('muestra alerta operativa comprensible cuando está suspendida post-activación (H2)', async () => {
    svcSpy.obtenerPanel.and.resolveTo({
      ...PANEL_MOCK,
      habilitado: false,
      primera_activacion_at: '2027-01-01T08:00:00-05:00',
      suspendida_post_activacion: true,
    });
    const fixture = TestBed.createComponent(NumeracionDocumentalComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('SUSPENDIDA — NUEVOS COBROS BLOQUEADOS');
    expect(text).toContain('No se permiten nuevos cobros sin número documental');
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
