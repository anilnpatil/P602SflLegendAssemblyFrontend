import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  OnChanges,
  OnDestroy,
  signal,
  SimpleChanges,
  inject,
} from '@angular/core';
import { LiveDataService } from '../../core/live-data/live-data.service';
import type { Subscription } from 'rxjs';
import type {
  LoadDisplacementGraph,
  LoadDisplacementPoint,
  QualityMachineCode,
  QualityNavigationSelection,
} from '../../core/live-data/quality-graph';

type Specification = {
  minLoad: number;
  maxLoad: number;
  minDisplacement: number;
  maxDisplacement: number;
};

type PlotPoint = LoadDisplacementPoint & {
  x: number;
  y: number;
  label: string;
  withinSpecification: boolean | null;
};

type ChartModel = {
  points: PlotPoint[];
  line: string;
  xTicks: { position: number; label: string }[];
  yTicks: { position: number; label: string }[];
  specificationWindow: { x: number; y: number; width: number; height: number } | null;
};

@Component({
  selector: 'app-quality-page',
  imports: [DatePipe],
  templateUrl: './quality-page.html',
  styleUrl: './quality-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class QualityPage implements OnChanges, OnDestroy {
  readonly selection = input<QualityNavigationSelection | null>(null);

  protected readonly machineCode = signal<QualityMachineCode>('30B');
  protected readonly barcode = signal('');
  protected readonly graph = signal<LoadDisplacementGraph | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly chartZoom = signal(1);
  protected readonly zoomPercent = computed(() => Math.round(this.chartZoom() * 100));
  protected readonly chartModel = computed(() => this.createChartModel(this.graph()));

  private readonly liveDataService = inject(LiveDataService);
  private liveRefreshTimer: ReturnType<typeof setInterval> | null = null;
  private activeRequest: Subscription | null = null;
  private requestPending = false;

  ngOnChanges(changes: SimpleChanges): void {
    if (!changes['selection']) {
      return;
    }

    this.stopLiveRefresh();
    this.cancelGraphRequest();
    const selection = this.selection();
    if (selection) {
      this.machineCode.set(selection.machineCode);
      this.barcode.set(selection.barcode);
      this.fitChart();
      this.fetchGraph(false);
      this.liveRefreshTimer = setInterval(() => this.fetchGraph(true), 5_000);
      return;
    }

    this.machineCode.set('30B');
    this.barcode.set('');
    this.graph.set(null);
    this.error.set(null);
    this.fitChart();
  }

  ngOnDestroy(): void {
    this.stopLiveRefresh();
    this.cancelGraphRequest();
  }

  protected updateMachine(event: Event): void {
    if (!(event.target instanceof HTMLSelectElement)) {
      return;
    }
    this.cancelGraphRequest();
    this.machineCode.set(event.target.value === '40B' ? '40B' : '30B');
    this.graph.set(null);
    this.error.set(null);
    this.fitChart();
  }

  protected updateBarcode(event: Event): void {
    if (event.target instanceof HTMLInputElement) {
      this.cancelGraphRequest();
      this.barcode.set(event.target.value);
      this.graph.set(null);
      this.error.set(null);
      this.fitChart();
    }
  }

  protected submitGraph(event: Event): void {
    event.preventDefault();
    this.stopLiveRefresh();
    this.fetchGraph(false);
  }

  protected zoomIn(): void {
    this.chartZoom.update((zoom) => Math.min(zoom + 0.25, 2.5));
  }

  protected zoomOut(): void {
    this.chartZoom.update((zoom) => Math.max(zoom - 0.25, 1));
  }

  protected fitChart(): void {
    this.chartZoom.set(1);
  }

  protected downloadCsv(): void {
    const graph = this.graph();
    if (!graph) {
      return;
    }

    const rows = [
      ['Machine', graph.machineCode],
      ['Barcode', graph.barcode],
      ['Cycle start time', graph.cycleStartTime ?? ''],
      ['Load min (kg)', graph.minLoad ?? ''],
      ['Load max (kg)', graph.maxLoad ?? ''],
      ['Displacement min (mm)', graph.minDisplacement ?? ''],
      ['Displacement max (mm)', graph.maxDisplacement ?? ''],
      [],
      ['Measurement', 'Load (kg)', 'Displacement (mm)', 'Specification'],
      ...graph.points.map((point) => [
        this.pointLabel(point.number),
        point.load ?? '',
        point.displacement ?? '',
        this.withinSpecification(point) === null
          ? ''
          : this.withinSpecification(point)
            ? 'Within range'
            : 'Out of range',
      ]),
    ];
    const csv = rows.map((row) => row.map((value) => this.csvCell(value)).join(',')).join('\r\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${this.safeFilename(graph.barcode)}.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  private fetchGraph(preserveGraph: boolean): void {
    const barcode = this.barcode().trim();
    if (!barcode) {
      this.error.set('Enter a barcode to generate a load vs. displacement graph.');
      return;
    }
    if (this.requestPending) {
      return;
    }

    this.requestPending = true;
    this.loading.set(true);
    if (!preserveGraph) {
      this.error.set(null);
      this.graph.set(null);
    }
    const request = this.liveDataService.getLoadDisplacementGraph(this.machineCode(), barcode).subscribe({
      next: (graph) => {
        this.graph.set(graph);
        this.error.set(null);
        this.loading.set(false);
        this.requestPending = false;
        this.activeRequest = null;
      },
      error: (requestError: unknown) => {
        if (!this.error()) {
          console.error('Failed to load quality load-displacement data.', requestError);
        }
        this.error.set('No quality data could be loaded for this machine and barcode.');
        this.loading.set(false);
        this.requestPending = false;
        this.activeRequest = null;
      },
    });
    this.activeRequest = request.closed ? null : request;
  }

  protected pointLabel(number: number): string {
    return number === 0 ? 'Actual' : `Point ${number}`;
  }

  protected withinSpecification(point: LoadDisplacementPoint): boolean | null {
    const graph = this.graph();
    const specification = graph ? this.validSpecification(graph) : null;
    if (
      !specification ||
      point.load === null ||
      point.displacement === null ||
      !Number.isFinite(point.load) ||
      !Number.isFinite(point.displacement)
    ) {
      return null;
    }

    return (
      point.load >= specification.minLoad &&
      point.load <= specification.maxLoad &&
      point.displacement >= specification.minDisplacement &&
      point.displacement <= specification.maxDisplacement
    );
  }

  private createChartModel(graph: LoadDisplacementGraph | null): ChartModel {
    const sourcePoints = graph?.points ?? [];
    const validPoints = sourcePoints.filter(
      (point): point is LoadDisplacementPoint & { load: number; displacement: number } =>
        point.load !== null &&
        point.displacement !== null &&
        Number.isFinite(point.load) &&
        Number.isFinite(point.displacement),
    );
    if (!graph || !validPoints.length) {
      return { points: [], line: '', xTicks: [], yTicks: [], specificationWindow: null };
    }

    const specification = this.validSpecification(graph);
    const displacements = validPoints.map((point) => point.displacement);
    const loads = validPoints.map((point) => point.load);
    if (specification) {
      displacements.push(specification.minDisplacement, specification.maxDisplacement);
      loads.push(specification.minLoad, specification.maxLoad);
    }

    const xDataMin = Math.min(...displacements);
    const xDataMax = Math.max(...displacements);
    const yDataMin = Math.min(...loads);
    const yDataMax = Math.max(...loads);
    const xPadding = (xDataMax - xDataMin || Math.max(Math.abs(xDataMin) * 0.1, 1)) * 0.05;
    const yPadding = (yDataMax - yDataMin || Math.max(Math.abs(yDataMin) * 0.1, 1)) * 0.05;
    const xMin = xDataMin - xPadding;
    const xMax = xDataMax + xPadding;
    const yMin = yDataMin - yPadding;
    const yMax = yDataMax + yPadding;
    const xScale = (value: number) => 82 + ((value - xMin) / (xMax - xMin)) * 680;
    const yScale = (value: number) => 245 - ((value - yMin) / (yMax - yMin)) * 213;
    const points = validPoints.map((point) => ({
      ...point,
      x: xScale(point.displacement),
      y: yScale(point.load),
      label: this.pointLabel(point.number),
      withinSpecification: this.withinSpecification(point),
    }));

    return {
      points,
      line: points.map((point) => `${point.x},${point.y}`).join(' '),
      xTicks: [0, 1, 2, 3, 4].map((step) => {
        const value = xMin + ((xMax - xMin) * step) / 4;
        return {
          position: 82 + (step / 4) * 680,
          label: Number(value.toPrecision(4)).toString(),
        };
      }),
      yTicks: [0, 1, 2, 3, 4].map((step) => {
        const value = yMin + ((yMax - yMin) * step) / 4;
        return {
          position: 245 - (step / 4) * 213,
          label: Number(value.toPrecision(4)).toString(),
        };
      }),
      specificationWindow: specification
        ? {
            x: xScale(specification.minDisplacement),
            y: yScale(specification.maxLoad),
            width: xScale(specification.maxDisplacement) - xScale(specification.minDisplacement),
            height: yScale(specification.minLoad) - yScale(specification.maxLoad),
          }
        : null,
    };
  }

  private validSpecification(graph: LoadDisplacementGraph): Specification | null {
    const { minLoad, maxLoad, minDisplacement, maxDisplacement } = graph;
    if (
      minLoad === null ||
      maxLoad === null ||
      minDisplacement === null ||
      maxDisplacement === null ||
      !Number.isFinite(minLoad) ||
      !Number.isFinite(maxLoad) ||
      !Number.isFinite(minDisplacement) ||
      !Number.isFinite(maxDisplacement) ||
      minLoad > maxLoad ||
      minDisplacement > maxDisplacement
    ) {
      return null;
    }

    return { minLoad, maxLoad, minDisplacement, maxDisplacement };
  }

  private stopLiveRefresh(): void {
    if (this.liveRefreshTimer !== null) {
      clearInterval(this.liveRefreshTimer);
      this.liveRefreshTimer = null;
    }
  }

  private cancelGraphRequest(): void {
    this.activeRequest?.unsubscribe();
    this.activeRequest = null;
    this.requestPending = false;
    this.loading.set(false);
  }

  private safeFilename(barcode: string): string {
    return barcode.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '') || 'barcode';
  }

  private csvCell(value: unknown): string {
    const text = value === null || value === undefined ? '' : String(value);
    const safeText = typeof value === 'string' && /^[=+\-@]/.test(text) ? `'${text}` : text;
    return `"${safeText.replaceAll('"', '""')}"`;
  }
}
