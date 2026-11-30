const randomHex = (byteLength) => {
  const bytes = new Uint8Array(byteLength);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

const nowUnixNano = () => `${BigInt(Math.round(performance.timeOrigin + performance.now())) * 1_000_000n}`;

const exportBrowserSpan = ({ traceId, spanId, name, method, url, statusCode, startNano, endNano, error }) => {
  const payload = {
    resourceSpans: [
      {
        resource: {
          attributes: [
            { key: "service.name", value: { stringValue: "store-web-browser" } },
            { key: "telemetry.sdk.language", value: { stringValue: "webjs" } },
          ],
        },
        scopeSpans: [
          {
            scope: { name: "store-catalog-browser", version: "1.0.0" },
            spans: [
              {
                traceId,
                spanId,
                name,
                kind: 3,
                startTimeUnixNano: startNano,
                endTimeUnixNano: endNano,
                attributes: [
                  { key: "http.request.method", value: { stringValue: method } },
                  { key: "url.path", value: { stringValue: url } },
                  ...(statusCode ? [{ key: "http.response.status_code", value: { intValue: String(statusCode) } }] : []),
                ],
                status: {
                  code: error || (statusCode && statusCode >= 500) ? 2 : 1,
                  ...(error ? { message: error.message } : {}),
                },
              },
            ],
          },
        ],
      },
    ],
  };

  try {
    void fetch("/otel/v1/traces", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Telemetry export must never disrupt storefront interactions.
  }
};

const tracedFetch = async (url, options = {}) => {
  const method = (options.method || "GET").toUpperCase();
  const traceId = randomHex(16);
  const spanId = randomHex(8);
  const traceparent = `00-${traceId}-${spanId}-01`;
  const headers = new Headers(options.headers || {});
  headers.set("traceparent", traceparent);

  const startNano = nowUnixNano();
  try {
    const response = await fetch(url, { ...options, headers });
    exportBrowserSpan({
      traceId,
      spanId,
      name: `${method} ${url}`,
      method,
      url,
      statusCode: response.status,
      startNano,
      endNano: nowUnixNano(),
    });
    return { response, traceId };
  } catch (error) {
    exportBrowserSpan({
      traceId,
      spanId,
      name: `${method} ${url}`,
      method,
      url,
      startNano,
      endNano: nowUnixNano(),
      error,
    });
    throw error;
  }
};

const renderTrace = (listId, header, traceId = null) => {
  const list = document.getElementById(listId);
  list.replaceChildren();
  const steps = header?.split(" -> ").filter(Boolean) ?? [];
  if (traceId) {
    steps.unshift(`w3c-trace:${traceId}`);
  }
  if (steps.length === 0) {
    const item = document.createElement("li");
    item.textContent = "Trace not available";
    list.appendChild(item);
    return;
  }

  for (const step of steps) {
    const item = document.createElement("li");
    item.textContent = step;
    list.appendChild(item);
  }
};

const loadProducts = async () => {
  const status = document.getElementById("status");
  try {
    const { response, traceId } = await tracedFetch("/api/products/cheapest");
    renderTrace("products-trace", response.headers.get("X-Request-Trace"), response.headers.get("X-Trace-ID") || traceId);
    if (!response.ok) throw new Error("The catalog API is unavailable.");
    const products = await response.json();
    status.textContent = "";
    const list = document.getElementById("products");
    for (const product of products) {
      const item = document.createElement("li");
      item.textContent = `${product.name} — $${Number(product.price).toFixed(2)}`;
      list.appendChild(item);
    }
  } catch (error) {
    status.textContent = error.message;
  }
};

const loadReviews = async () => {
  const status = document.getElementById("reviews-status");
  try {
    const { response, traceId } = await tracedFetch("/api/products/ST-001/reviews");
    renderTrace("reviews-trace", response.headers.get("X-Request-Trace"), response.headers.get("X-Trace-ID") || traceId);
    if (!response.ok) throw new Error("The reviews API is unavailable.");
    const { reviews } = await response.json();
    status.textContent = reviews.length === 0 ? "No reviews yet." : "";
    const list = document.getElementById("reviews");
    for (const review of reviews) {
      const item = document.createElement("li");
      item.textContent = `${review.reviewer} — ${review.rating}/5: ${review.comment}`;
      list.appendChild(item);
    }
  } catch (error) {
    status.textContent = error.message;
  }
};

const queryEndpoint = async (path, method = "GET") => {
  const status = document.getElementById("api-result-status");
  const result = document.getElementById("api-result");
  status.textContent = "Request in progress...";
  result.textContent = "";
  try {
    const { response, traceId } = await tracedFetch(`/api${path}`, { method });
    renderTrace("api-trace", response.headers.get("X-Request-Trace"), response.headers.get("X-Trace-ID") || traceId);
    const payload = await response.json();
    result.textContent = JSON.stringify(payload, null, 2);
    status.textContent = `${method} ${path} — HTTP ${response.status}`;
  } catch (error) {
    renderTrace("api-trace", null);
    status.textContent = error.message;
  }
};

document.getElementById("query-api").addEventListener("click", () => {
  void queryEndpoint(document.getElementById("api-endpoint").value);
});

document.getElementById("clear-cache").addEventListener("click", () => {
  void queryEndpoint("/cache/clear", "POST");
});

void Promise.all([loadProducts(), loadReviews()]);
