export const EXCHANGES = {
  events: "store.events",
  dlx: "store.dlx",
};

export const QUEUES = {
  reviewsCreated: "reviews.created",
  reviewsDlq: "reviews.dlq",
  catalogChanged: "catalog.changed",
  catalogRefresh: "catalog.refresh",
  catalogDlq: "catalog.dlq",
};

export const ROUTING_KEYS = {
  reviewsCreated: "reviews.created",
  reviewsDlq: "reviews.dlq",
  catalogChanged: "catalog.changed",
  catalogRefresh: "catalog.refresh",
  catalogDlq: "catalog.dlq",
};

export const assertTopology = async (channel) => {
  await channel.assertExchange(EXCHANGES.events, "topic", { durable: true });
  await channel.assertExchange(EXCHANGES.dlx, "direct", { durable: true });

  await channel.assertQueue(QUEUES.reviewsDlq, {
    durable: true,
    arguments: { "x-queue-type": "quorum" },
  });
  await channel.bindQueue(QUEUES.reviewsDlq, EXCHANGES.dlx, ROUTING_KEYS.reviewsDlq);

  await channel.assertQueue(QUEUES.catalogDlq, {
    durable: true,
    arguments: { "x-queue-type": "quorum" },
  });
  await channel.bindQueue(QUEUES.catalogDlq, EXCHANGES.dlx, ROUTING_KEYS.catalogDlq);

  await channel.assertQueue(QUEUES.reviewsCreated, {
    durable: true,
    arguments: {
      "x-queue-type": "quorum",
      "x-dead-letter-exchange": EXCHANGES.dlx,
      "x-dead-letter-routing-key": ROUTING_KEYS.reviewsDlq,
      "x-delivery-limit": 5,
    },
  });
  await channel.bindQueue(QUEUES.reviewsCreated, EXCHANGES.events, ROUTING_KEYS.reviewsCreated);

  await channel.assertQueue(QUEUES.catalogChanged, {
    durable: true,
    arguments: {
      "x-queue-type": "quorum",
      "x-dead-letter-exchange": EXCHANGES.dlx,
      "x-dead-letter-routing-key": ROUTING_KEYS.catalogDlq,
      "x-delivery-limit": 5,
    },
  });
  await channel.bindQueue(QUEUES.catalogChanged, EXCHANGES.events, ROUTING_KEYS.catalogChanged);

  await channel.assertQueue(QUEUES.catalogRefresh, {
    durable: true,
    arguments: {
      "x-queue-type": "quorum",
      "x-dead-letter-exchange": EXCHANGES.dlx,
      "x-dead-letter-routing-key": ROUTING_KEYS.catalogDlq,
      "x-delivery-limit": 5,
    },
  });
  await channel.bindQueue(QUEUES.catalogRefresh, EXCHANGES.events, ROUTING_KEYS.catalogRefresh);
};
