import { EXCHANGES, ROUTING_KEYS } from "./topology.js";

export class PermanentMessageError extends Error {
  constructor(message) {
    super(message);
    this.name = "PermanentMessageError";
  }
}

export const parseMessageJson = (msg) => {
  try {
    const payload = JSON.parse(msg.content.toString("utf8"));
    if (payload === null || typeof payload !== "object" || Array.isArray(payload)) {
      throw new PermanentMessageError("Message payload must be a JSON object");
    }
    return payload;
  } catch (error) {
    if (error instanceof PermanentMessageError) throw error;
    throw new PermanentMessageError("Message payload is not valid JSON");
  }
};

export const validateReviewMessage = (payload) => {
  const rawId = payload.eventId ?? payload.messageId ?? payload.idempotencyKey;
  const eventId = typeof rawId === "string" ? rawId.trim() : "";
  const sku = typeof payload.sku === "string" ? payload.sku.trim() : "";
  const reviewer = typeof payload.reviewer === "string" ? payload.reviewer.trim() : "";
  const comment = typeof payload.comment === "string" ? payload.comment.trim() : "";
  const rating = payload.rating;

  if (
    !eventId ||
    !/^[A-Za-z0-9-]+$/.test(sku) ||
    reviewer.length < 1 ||
    reviewer.length > 80 ||
    !Number.isInteger(rating) ||
    rating < 1 ||
    rating > 5 ||
    comment.length < 1 ||
    comment.length > 1000
  ) {
    throw new PermanentMessageError("Review event failed schema validation");
  }

  const parsedDate = payload.createdAt ? new Date(payload.createdAt) : new Date();
  if (Number.isNaN(parsedDate.getTime())) {
    throw new PermanentMessageError("Review event has an invalid createdAt timestamp");
  }

  return {
    eventId,
    sku,
    reviewer,
    rating,
    comment,
    createdAt: parsedDate,
  };
};

export const createHandlers = ({
  reviewsCollection,
  pool,
  redis,
  publishRefresh,
  options,
  logger = console,
}) => {
  const handleReviewCreated = async (payload) => {
    const review = validateReviewMessage(payload);
    try {
      const result = await reviewsCollection.updateOne(
        { eventId: review.eventId },
        { $setOnInsert: review },
        { upsert: true },
      );
      const duplicate = result.upsertedCount === 0;
      logger.log(
        JSON.stringify({
          event: "reviews.created.processed",
          eventId: review.eventId,
          sku: review.sku,
          duplicate,
        }),
      );
      return { status: duplicate ? "duplicate" : "inserted", eventId: review.eventId };
    } catch (error) {
      if (error?.code === 11000) {
        logger.log(
          JSON.stringify({
            event: "reviews.created.duplicate_race",
            eventId: review.eventId,
            sku: review.sku,
          }),
        );
        return { status: "duplicate", eventId: review.eventId };
      }
      throw error;
    }
  };

  const handleCatalogChanged = async (payload) => {
    const keys =
      Array.isArray(payload.keys) && payload.keys.length > 0
        ? payload.keys.filter((key) => typeof key === "string" && key.length > 0)
        : [options.productsCacheKey];

    if (!redis.isReady) {
      throw new Error("Redis is unavailable during catalog.changed invalidation");
    }

    const deleted = await redis.del(keys);
    const shouldRefresh = payload.refresh !== false;
    if (shouldRefresh && typeof publishRefresh === "function") {
      await publishRefresh({
        reason: payload.reason || "catalog.changed",
        cacheKey: options.productsCacheKey,
        requestedAt: new Date().toISOString(),
      });
    }

    logger.log(
      JSON.stringify({
        event: "catalog.changed.processed",
        keys,
        deleted,
        enqueuedRefresh: shouldRefresh,
      }),
    );
    return { deleted, keys, enqueuedRefresh: shouldRefresh };
  };

  const handleCatalogRefresh = async (payload) => {
    const cacheKey =
      typeof payload.cacheKey === "string" && payload.cacheKey.length > 0
        ? payload.cacheKey
        : options.productsCacheKey;

    if (!redis.isReady) {
      throw new Error("Redis is unavailable during catalog.refresh");
    }

    const lockAcquired = await redis.set(options.refreshLockKey, options.workerId, {
      NX: true,
      EX: options.refreshLockTtlSeconds,
    });

    if (!lockAcquired) {
      logger.log(
        JSON.stringify({
          event: "catalog.refresh.coalesced",
          cacheKey,
          workerId: options.workerId,
        }),
      );
      return { status: "coalesced", cacheKey };
    }

    try {
      const [products] = await pool.execute(
        "SELECT id, sku, name, description, price FROM products ORDER BY price ASC, id ASC LIMIT 10",
      );
      await redis.set(cacheKey, JSON.stringify(products), { EX: options.cacheTtlSeconds });
      logger.log(
        JSON.stringify({
          event: "catalog.refresh.warmed",
          cacheKey,
          productCount: products.length,
          workerId: options.workerId,
        }),
      );
      return { status: "warmed", cacheKey, productCount: products.length };
    } finally {
      try {
        const owner = await redis.get(options.refreshLockKey);
        if (owner === options.workerId) {
          await redis.del(options.refreshLockKey);
        }
      } catch (unlockError) {
        logger.warn("Failed to release refresh lock:", unlockError.message);
      }
    }
  };

  return {
    handleReviewCreated,
    handleCatalogChanged,
    handleCatalogRefresh,
    publishTarget: {
      exchange: EXCHANGES.events,
      refreshRoutingKey: ROUTING_KEYS.catalogRefresh,
    },
  };
};
