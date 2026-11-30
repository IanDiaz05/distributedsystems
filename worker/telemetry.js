import process from "node:process";

let sdk = null;
const enabled = process.env.OTEL_SDK_DISABLED !== "true" && Boolean(process.env.OTEL_EXPORTER_OTLP_ENDPOINT);

if (enabled) {
  try {
    const [{ NodeSDK }, { getNodeAutoInstrumentations }, { OTLPTraceExporter }, { OTLPMetricExporter }, sdkNode] =
      await Promise.all([
        import("@opentelemetry/sdk-node"),
        import("@opentelemetry/auto-instrumentations-node"),
        import("@opentelemetry/exporter-trace-otlp-http"),
        import("@opentelemetry/exporter-metrics-otlp-http"),
        import("@opentelemetry/sdk-node"),
      ]);

    const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT.replace(/\/$/, "");
    const traceExporter = new OTLPTraceExporter({
      url: process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT || `${endpoint}/v1/traces`,
    });
    const metricReader = new sdkNode.metrics.PeriodicExportingMetricReader({
      exporter: new OTLPMetricExporter({
        url: process.env.OTEL_EXPORTER_OTLP_METRICS_ENDPOINT || `${endpoint}/v1/metrics`,
      }),
      exportIntervalMillis: Number(process.env.OTEL_METRIC_EXPORT_INTERVAL || 15_000),
    });

    sdk = new NodeSDK({
      serviceName: process.env.OTEL_SERVICE_NAME || "store-worker",
      traceExporter,
      metricReader,
      instrumentations: [
        getNodeAutoInstrumentations({
          "@opentelemetry/instrumentation-fs": { enabled: false },
          "@opentelemetry/instrumentation-dns": { enabled: false },
        }),
      ],
    });

    sdk.start();
    const stopSdk = () => {
      sdk?.shutdown().catch((err) => console.error("OTel shutdown error:", err));
    };
    process.once("SIGTERM", stopSdk);
    process.once("SIGINT", stopSdk);
  } catch (error) {
    console.warn("OpenTelemetry initialization skipped:", error.message);
  }
}

export const getOtelApi = async () => {
  try {
    return await import("@opentelemetry/api");
  } catch {
    return null;
  }
};
