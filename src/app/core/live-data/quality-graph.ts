export type QualityMachineCode = '30B' | '40B';

export type QualityNavigationSelection = {
  machineCode: QualityMachineCode;
  barcode: string;
};

export type LoadDisplacementPoint = {
  number: number;
  load: number | null;
  displacement: number | null;
};

export type LoadDisplacementGraph = {
  machineCode: QualityMachineCode;
  barcode: string;
  cycleStartTime: string | null;
  minLoad: number | null;
  maxLoad: number | null;
  minDisplacement: number | null;
  maxDisplacement: number | null;
  points: LoadDisplacementPoint[];
};
