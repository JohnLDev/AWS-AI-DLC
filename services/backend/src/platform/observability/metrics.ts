import type { Logger } from 'pino';

export type MetricUnit = 'Count' | 'Milliseconds' | 'Seconds' | 'None';

export const METRIC_NAMESPACE = 'KycOnboarding';

/**
 * Publica uma métrica no Embedded Metric Format (EMF). O CloudWatch Logs extrai a métrica
 * da linha de log, sem chamada de API adicional. Dimensões não podem conter dados pessoais.
 */
export function emitMetric(
  logger: Logger,
  name: string,
  value: number,
  unit: MetricUnit = 'Count',
  dimensions: Record<string, string> = {},
): void {
  const dimensionKeys = Object.keys(dimensions);
  logger.info(
    {
      _aws: {
        Timestamp: Date.now(),
        CloudWatchMetrics: [
          {
            Namespace: METRIC_NAMESPACE,
            Dimensions: [dimensionKeys],
            Metrics: [{ Name: name, Unit: unit }],
          },
        ],
      },
      ...dimensions,
      [name]: value,
    },
    `metric ${name}`,
  );
}
