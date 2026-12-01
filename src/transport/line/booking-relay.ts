import type { FastifyInstance } from "fastify";
import { verifyLineSignature } from "../../line-signature.js";

const origin =
  "https://hhc-line-harness-api.internal.gentleriver-81abd7bc.eastasia.azurecontainerapps.io";
const kinds = ["vehicle", "venue"] as const;
export type BookingRelay = { profile: (typeof kinds)[number]; botId: string; secret: string };

export function loadBookingRelays(
  env: NodeJS.ProcessEnv,
  reservedSecrets: string[]
): BookingRelay[] {
  const relays: BookingRelay[] = [];
  for (const profile of kinds) {
    const prefix = "BOOKING_" + profile.toUpperCase();
    const secret = env[prefix + "_CHANNEL_SECRET"];
    const botId = env[prefix + "_BOT_ID"];
    if (secret === undefined && botId === undefined) continue;
    if (
      !secret ||
      !/^[a-f0-9]{32}$/i.test(secret) ||
      !botId ||
      !/^U[0-9a-f]{32}$/.test(botId) ||
      reservedSecrets.includes(secret) ||
      relays.some((r) => r.secret === secret || r.botId === botId)
    )
      throw Error("Invalid booking relay identity");
    relays.push({ profile, botId, secret });
  }
  return relays;
}

export function registerBookingRelays(
  app: FastifyInstance,
  relays: BookingRelay[],
  forward: typeof fetch = fetch
) {
  for (const relay of relays) {
    const path = "/api/line/webhook/booking-" + relay.profile;
    app.post(path, async (request, reply) => {
      const signature = request.headers["x-line-signature"];
      const body = request.body;
      if (
        !Buffer.isBuffer(body) ||
        typeof signature !== "string" ||
        !verifyLineSignature(body, signature, relay.secret)
      )
        return reply.code(400).send({ ok: false, error: "invalid_webhook" });
      try {
        const payload = JSON.parse(body.toString("utf8"));
        if (
          payload?.destination !== relay.botId ||
          !Array.isArray(payload.events) ||
          payload.events.length > 100
        )
          return reply.code(400).send({ ok: false, error: "invalid_webhook" });
      } catch {
        return reply.code(400).send({ ok: false, error: "invalid_webhook" });
      }
      try {
        const response = await forward(origin + path, {
          method: "POST",
          body: Uint8Array.from(body),
          headers: { "content-type": "application/json", "x-line-signature": signature },
          redirect: "error",
          signal: AbortSignal.timeout(10000)
        });
        await response.body?.cancel();
        if (response.status === 200) return { ok: true };
      } catch {
        /* LINE retries the original signed delivery. */
      }
      return reply.code(503).send({ ok: false, error: "harness_handoff_unavailable" });
    });
  }
}
