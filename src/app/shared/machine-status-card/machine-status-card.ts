import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { getMachineOperations } from '../../core/live-data/machine-operations';
import type { MachineOperation } from '../../core/live-data/machine-operations';
import type { MachineStatus } from '../../core/live-data/machine-status';
import type { QualityNavigationSelection } from '../../core/live-data/quality-graph';

@Component({
  selector: 'app-machine-status-card',
  templateUrl: './machine-status-card.html',
  styleUrl: './machine-status-card.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MachineStatusCard {
  readonly machine = input.required<MachineStatus>();
  readonly machineSelected = output<MachineStatus>();
  readonly qualitySelected = output<QualityNavigationSelection>();
  protected readonly operations = computed(() => getMachineOperations(this.machine()));

  protected openQualityGraph(): void {
    const machine = this.machine();
    if ((machine.machineCode === '30B' || machine.machineCode === '40B') && machine.barcode) {
      this.qualitySelected.emit({
        machineCode: machine.machineCode,
        barcode: machine.barcode,
      });
    }
  }

  protected measurementLabel(operation: MachineOperation, qualifier: string): string {
    const valueBeforeName =
      this.machine().machineCode === '30B' || this.machine().machineCode === '40B';
    const label = valueBeforeName
      ? `${qualifier} ${operation.name} VALUE`
      : `${operation.name} ${qualifier} VALUE`;

    return `${label} (${operation.unit})`;
  }
}
