import amqp from "amqplib";

export const RABBITMQ_EXCHANGE = "store.events";
export const RABBITMQ_DLX = "store.dlx";

export const assertStoreTopology = async (channel) => {
  await channel.assertExchange(RABBITMQ_EXCHANGE, "topic", { durable: true });
  await channel.assertExchange(RABBITMQ_DLX, "direct", { durable: true });

  await channel.assertQueue("reviews.dlq", {
    durable: true,
    arguments: { "x-queue-type": "quorum" },
  });
  await channel.bindQueue("reviews.dlq", RABBITMQ_DLX, "reviews.dlq");

  await channel.assertQueue("catalog.dlq", {
    durable: true,
    arguments: { "x-queue-type": "quorum" },
  });
  await channel.bindQueue("catalog.dlq", RABBITMQ_DLX, "catalog.dlq");

  await channel.assertQueue("reviews.created", {
    durable: true,
    arguments: {
      "x-queue-type": "quorum",
      "x-dead-letter-exchange": RABBITMQ_DLX,
      "x-dead-letter-routing-key": "reviews.dlq",
      "x-delivery-limit": 5,
    },
  });
  await channel.bindQueue("reviews.created", RABBITMQ_EXCHANGE, "reviews.created");

  await channel.assertQueue("catalog.changed", {
    durable: true,
    arguments: {
      "x-queue-type": "quorum",
      "x-dead-letter-exchange": RABBITMQ_DLX,
      "x-dead-letter-routing-key": "catalog.dlq",
      "x-delivery-limit": 5,
    },
  });
  await channel.bindQueue("catalog.changed", RABBITMQ_EXCHANGE, "catalog.changed");

  await channel.assertQueue("catalog.refresh", {
    durable: true,
    arguments: {
      "x-queue-type": "quorum",
      "x-dead-letter-exchange": RABBITMQ_DLX,
      "x-dead-letter-routing-key": "catalog.dlq",
      "x-delivery-limit": 5,
    },
  });
  await channel.bindQueue("catalog.refresh", RABBITMQ_EXCHANGE, "catalog.refresh");
};

export const createRabbitPublisher = (url, { logger = console } = {}) => {
  let connection = null;
  let channel = null;
  let ready = false;
  let closed = false;
  let reconnectTimer = null;

  const connect = async (attempt = 1) => {
    if (closed || !url) return;
    try {
      const conn = await amqp.connect(url, { heartbeat: 30 });
      connection = conn;

      conn.on("error", (error) => {
        logger.error("RabbitMQ publisher connection error:", error.message);
      });
      conn.on("close", () => {
        ready = false;
        channel = null;
        connection = null;
        if (!closed) {
          const delay = Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5));
          reconnectTimer = setTimeout(() => void connect(attempt + 1), delay);
        }
      });

      const confirmChannel = await conn.createConfirmChannel();
      await assertStoreTopology(confirmChannel);
      channel = confirmChannel;
      ready = true;
      logger.log("RabbitMQ publisher connected and topology verified");
    } catch (error) {
      ready = false;
      const delay = Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5));
      logger.warn(`RabbitMQ publisher connect failed (attempt ${attempt}): ${error.message}; retrying in ${delay}ms`);
      reconnectTimer = setTimeout(() => void connect(attempt + 1), delay);
    }
  };

  const publish = async (routingKey, payload, headers = {}, messageId = undefined) => {
    if (!ready || !channel) {
      throw new Error("RabbitMQ publisher is unavailable");
    }
    const body = Buffer.from(JSON.stringify(payload));
    await new Promise((resolve, reject) => {
      channel.publish(
        RABBITMQ_EXCHANGE,
        routingKey,
        body,
        {
          persistent: true,
          contentType: "application/json",
          messageId,
          timestamp: Math.floor(Date.now() / 1000),
          headers,
        },
        (error) => {
          if (error) reject(error);
          else resolve();
        },
      );
    });
  };

  return {
    connect: () => void connect(),
    isConfigured: () => Boolean(url),
    isReady: () => ready,
    publishReviewCreated: (reviewEvent, headers = {}) =>
      publish("reviews.created", reviewEvent, headers, reviewEvent.eventId),
    publishCatalogChanged: (event, headers = {}) =>
      publish("catalog.changed", event, headers, event.eventId),
    publishCatalogRefresh: (event, headers = {}) =>
      publish("catalog.refresh", event, headers, event.eventId),
    close: async () => {
      closed = true;
      ready = false;
      clearTimeout(reconnectTimer);
      await Promise.allSettled([channel?.close(), connection?.close()]);
    },
  };
};
