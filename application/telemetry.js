import { randomBytes } from "node:crypto";
import process from "node:process";

const TRACEPARENT_RE = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i;

let sdk = null;
let otelApi = null;

const enabled = process.env.OTEL_SDK_DISABLED !== "true" && Boolean(process.env.OTEL_EXPORTER_OTLP_ENDPOINT);

if (enabled) {
  try {
    const [{ NodeSDK }, { getNodeAutoInstrumentations }, { OTLPTraceExporter }, { OTLPMetricExporter }, sdkNode, api] =
      await Promise.all([
        import("@opentelemetry/sdk-node"),
        import("@opentelemetry/auto-instrumentations-node"),
        import("@opentelemetry/exporter-trace-otlp-http"),
        import("@opentelemetry/exporter-metrics-otlp-http"),
        import("@opentelemetry/sdk-node"),
        import("@opentelemetry/api"),
      ]);

    otelApi = api;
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
      serviceName: process.env.OTEL_SERVICE_NAME || "store-api",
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

export const resolveW3CTraceContext = (incomingHeaders = {}) => {
  if (otelApi) {
    const activeSpan = otelApi.trace.getActiveSpan();
    if (activeSpan) {
      const sc = activeSpan.spanContext();
      if (sc?.traceId && sc?.spanId) {
        const flags = (sc.traceFlags & 1).toString(16).padStart(2, "0");
        const carrier = {};
        otelApi.propagation.inject(otelApi.context.active(), carrier);
        return {
          traceId: sc.traceId,
          spanId: sc.spanId,
          traceparent: carrier.traceparent || `00-${sc.traceId}-${sc.spanId}-${flags}`,
          tracestate: carrier.tracestate || incomingHeaders.tracestate || undefined,
        };
      }
    }
  }

  const rawHeader = typeof incomingHeaders.traceparent === "string" ? incomingHeaders.traceparent.trim() : "";
  const match = TRACEPARENT_RE.exec(rawHeader);
  const traceId = match && !/^0+$/.test(match[2]) ? match[2].toLowerCase() : randomBytes(16).toString("hex");
  const spanId = randomBytes(8).toString("hex");
  const flags = match ? match[4].toLowerCase() : "01";
  return {
    traceId,
    spanId,
    traceparent: `00-${traceId}-${spanId}-${flags}`,
    tracestate: typeof incomingHeaders.tracestate === "string" ? incomingHeaders.tracestate : undefined,
  };
};

export const injectTraceHeaders = (target = {}, fallbackTraceContext = null) => {
  const headers = { ...target };
  if (otelApi) {
    otelApi.propagation.inject(otelApi.context.active(), headers);
  }
  if (!headers.traceparent && fallbackTraceContext?.traceparent) {
    headers.traceparent = fallbackTraceContext.traceparent;
  }
  if (!headers.tracestate && fallbackTraceContext?.tracestate) {
    headers.tracestate = fallbackTraceContext.tracestate;
  }
  return headers;
};
