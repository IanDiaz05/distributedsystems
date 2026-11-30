import { createServer } from "node:http";
import amqp from "amqplib";
import { MongoClient } from "mongodb";
import mysql from "mysql2/promise";
import { createSentinel } from "redis";
import {
  mongoAuthSource,
  mongoUri,
  positiveInteger,
  rabbitmqUrl,
  required,
  sentinelOptions,
  sqlOptions,
  workerOptions,
} from "./config.js";
import { PermanentMessageError, createHandlers, parseMessageJson } from "./handlers.js";
import { getOtelApi } from "./telemetry.js";
import { EXCHANGES, QUEUES, ROUTING_KEYS, assertTopology } from "./topology.js";

const options = workerOptions();
const otel = await getOtelApi();
const tracer = otel?.trace?.getTracer("store-worker", "1.0.0");

const pool = mysql.createPool({
  ...sqlOptions(),
  waitForConnections: true,
  connectionLimit: positiveInteger("DB_POOL_LIMIT", 5),
  queueLimit: positiveInteger("DB_QUEUE_LIMIT", 10),
  maxIdle: positiveInteger("DB_POOL_LIMIT", 5),
  idleTimeout: 30_000,
});

const mongo = new MongoClient(mongoUri(), {
  auth: {
    username: required("MONGO_USER"),
    password: required("MONGO_PASSWORD"),
  },
  authSource: mongoAuthSource(),
  serverSelectionTimeoutMS: 5000,
  connectTimeoutMS: 3000,
  socketTimeoutMS: 5000,
  writeConcern: { w: "majority", wtimeoutMS: 5000 },
});

const redis = createSentinel(sentinelOptions());
redis.on("error", (error) => console.error("Worker Redis error:", error.message));

let amqpConnection = null;
let amqpChannel = null;
let rabbitmqReady = false;
let shuttingDown = false;
let reconnectTimer = null;
let redisReconnectTimer = null;

const ensureRedisConnected = () => {
  if (shuttingDown || redis.isOpen) return;
  redis.connect().catch((error) => {
    console.warn("Worker Redis connect failed; retrying in 5s:", error.message);
    clearTimeout(redisReconnectTimer);
    redisReconnectTimer = setTimeout(ensureRedisConnected, 5000);
  });
};

const normalizeHeaders = (rawHeaders = {}) => {
  const normalized = {};
  for (const [key, value] of Object.entries(rawHeaders || {})) {
    if (value === undefined || value === null) continue;
    normalized[key.toLowerCase()] = Buffer.isBuffer(value) ? value.toString("utf8") : String(value);
  }
  return normalized;
};

const runInExtractedContext = async (queueName, rawHeaders, fn) => {
  if (!otel || !tracer) {
    return fn();
  }
  const carrier = normalizeHeaders(rawHeaders);
  const extractedCtx = otel.propagation.extract(otel.ROOT_CONTEXT, carrier);
  return otel.context.with(extractedCtx, () =>
    tracer.startActiveSpan(
      `${queueName} process`,
      {
        kind: otel.SpanKind.CONSUMER,
        attributes: {
          "messaging.system": "rabbitmq",
          "messaging.destination.name": queueName,
          "messaging.operation": "process",
          "service.instance.id": options.workerId,
        },
      },
      async (span) => {
        try {
          const result = await fn();
          span.setStatus({ code: otel.SpanStatusCode.OK });
          return result;
        } catch (error) {
          span.recordException(error);
          span.setStatus({ code: otel.SpanStatusCode.ERROR, message: error.message });
          throw error;
        } finally {
          span.end();
        }
      },
    ),
  );
};

const injectOutboundHeaders = (existingHeaders = {}) => {
  const headers = { ...existingHeaders };
  if (otel) {
    otel.propagation.inject(otel.context.active(), headers);
  }
  return headers;
};

const start = async () => {
  await mongo.connect();
  const reviewsCollection = mongo.db(required("MONGO_DB")).collection("product_reviews");
  await reviewsCollection.createIndex({ eventId: 1 }, { unique: true, sparse: true });
  await reviewsCollection.createIndex({ sku: 1, createdAt: -1 });

  ensureRedisConnected();

  const publishRefresh = async (payload, incomingHeaders = {}) => {
    if (!amqpChannel) throw new Error("RabbitMQ channel is not ready");
    const headers = injectOutboundHeaders(normalizeHeaders(incomingHeaders));
    amqpChannel.publish(
      EXCHANGES.events,
      ROUTING_KEYS.catalogRefresh,
      Buffer.from(JSON.stringify(payload)),
      {
        persistent: true,
        contentType: "application/json",
        headers,
      },
    );
  };

  const handlers = createHandlers({
    reviewsCollection,
    pool,
    redis,
    publishRefresh,
    options,
  });

  const consumeQueue = async (channel, queueName, handler) => {
    await channel.consume(
      queueName,
      async (msg) => {
        if (!msg) return;
        const headers = msg.properties?.headers || {};
        try {
          await runInExtractedContext(queueName, headers, async () => {
            const payload = parseMessageJson(msg);
            await handler(payload, headers);
          });
          channel.ack(msg);
        } catch (error) {
          if (error instanceof PermanentMessageError) {
            console.error(`Permanent error on ${queueName}; routing to DLQ:`, error.message);
            channel.nack(msg, false, false);
          } else {
            console.error(`Transient error on ${queueName}; requeuing:`, error.message);
            channel.nack(msg, false, true);
          }
        }
      },
      { noAck: false },
    );
  };

  const connectRabbitMQ = async (attempt = 1) => {
    if (shuttingDown) return;
    try {
      const connection = await amqp.connect(rabbitmqUrl(), { heartbeat: 30 });
      amqpConnection = connection;

      connection.on("error", (error) => {
        console.error("RabbitMQ connection error:", error.message);
      });
      connection.on("close", () => {
        rabbitmqReady = false;
        amqpChannel = null;
        amqpConnection = null;
        if (!shuttingDown) {
          const delay = Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5));
          console.warn(`RabbitMQ connection closed; reconnecting in ${delay}ms`);
          reconnectTimer = setTimeout(() => void connectRabbitMQ(attempt + 1), delay);
        }
      });

      const channel = await connection.createChannel();
      await channel.prefetch(options.prefetch);
      await assertTopology(channel);

      await consumeQueue(channel, QUEUES.reviewsCreated, handlers.handleReviewCreated);
      await consumeQueue(channel, QUEUES.catalogChanged, handlers.handleCatalogChanged);
      await consumeQueue(channel, QUEUES.catalogRefresh, handlers.handleCatalogRefresh);

      amqpChannel = channel;
      rabbitmqReady = true;
      console.log(`Worker ${options.workerId} consuming quorum queues: ${QUEUES.reviewsCreated}, ${QUEUES.catalogChanged}, ${QUEUES.catalogRefresh}`);
    } catch (error) {
      rabbitmqReady = false;
      const delay = Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5));
      console.error(`RabbitMQ connect failed (attempt ${attempt}): ${error.message}; retrying in ${delay}ms`);
      reconnectTimer = setTimeout(() => void connectRabbitMQ(attempt + 1), delay);
    }
  };

  void connectRabbitMQ();

  const server = createServer((request, response) => {
    const pathname = new URL(request.url, "http://localhost").pathname;
    if (request.method === "GET" && pathname === "/healthz") {
      response.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      response.end(JSON.stringify({ status: "ok", worker: options.workerId }));
      return;
    }

    if (request.method === "GET" && pathname === "/readyz") {
      void (async () => {
        if (!rabbitmqReady) {
          throw new Error("RabbitMQ consumer not connected");
        }
        if (!redis.isReady) {
          ensureRedisConnected();
          throw new Error("Redis Sentinel master not ready");
        }
        await Promise.all([pool.query("SELECT 1"), mongo.db().command({ ping: 1 }), redis.ping()]);
        response.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        response.end(
          JSON.stringify({
            status: "ready",
            worker: options.workerId,
            dependencies: {
              rabbitmq: "ok",
              mariadb: "ok",
              mongodb: "ok",
              redis: "ok",
            },
          }),
        );
      })().catch((error) => {
        response.writeHead(503, { "content-type": "application/json; charset=utf-8" });
        response.end(JSON.stringify({ status: "not_ready", error: error.message }));
      });
      return;
    }

    response.writeHead(404, { "content-type": "application/json; charset=utf-8" });
    response.end(JSON.stringify({ error: "Not found" }));
  });

  server.listen(options.healthPort, "0.0.0.0", () => {
    console.log(`Worker health server listening on port ${options.healthPort}`);
  });

  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearTimeout(reconnectTimer);
    clearTimeout(redisReconnectTimer);
    rabbitmqReady = false;
    server.close();
    await Promise.allSettled([
      amqpChannel?.close(),
      amqpConnection?.close(),
      pool.end(),
      mongo.close(),
      redis.isOpen ? redis.quit() : Promise.resolve(),
    ]);
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
};

start().catch((error) => {
  console.error("Worker startup failed:", error);
  process.exitCode = 1;
});
