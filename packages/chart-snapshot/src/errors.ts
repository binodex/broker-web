// Every failure carries a code and whether asking again may help: a timeout
// or a market-data outage passes, a bad parameter or an unknown pair does not.
export class ChartSnapshotError extends Error {
  readonly code: string;
  readonly retry: boolean;

  constructor(code: string, message: string, retry = false) {
    super(message);
    this.name = "ChartSnapshotError";
    this.code = code;
    this.retry = retry;
  }
}

export const isChartSnapshotError = (
  error: unknown,
): error is ChartSnapshotError => error instanceof ChartSnapshotError;
