import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { loadBookingRelays, registerBookingRelays } from "../transport/line/booking-relay.js";
import { signLineBody } from "../line-signature.js";

describe("dedicated booking relays", () => {
  const env = {
    BOOKING_VEHICLE_BOT_ID: "U" + "a".repeat(32),
    BOOKING_VEHICLE_CHANNEL_SECRET: "b".repeat(32),
    BOOKING_VENUE_BOT_ID: "U" + "c".repeat(32),
    BOOKING_VENUE_CHANNEL_SECRET: "d".repeat(32)
  };
  it("uses separately verified destinations, raw bytes and fixed private URLs", async () => {
    const app = Fastify();
    app.removeContentTypeParser("application/json");
    app.addContentTypeParser("application/json", { parseAs: "buffer" }, (_req, body, done) =>
      done(null, body)
    );
    const forward = vi.fn(async () => new Response(null, { status: 200 }));
    registerBookingRelays(app, loadBookingRelays(env, []), forward);
    for (const profile of ["vehicle", "venue"] as const) {
      const vehicle = profile === "vehicle",
        bot = vehicle ? env.BOOKING_VEHICLE_BOT_ID : env.BOOKING_VENUE_BOT_ID;
      const secret = vehicle
        ? env.BOOKING_VEHICLE_CHANNEL_SECRET
        : env.BOOKING_VENUE_CHANNEL_SECRET;
      const body = Buffer.from(JSON.stringify({ destination: bot, events: [] }, null, 2));
      const send = (endpoint: string, signature: string) =>
        app.inject({
          method: "POST",
          url: "/api/line/webhook/booking-" + endpoint,
          headers: { "content-type": "application/json", "x-line-signature": signature },
          payload: body
        });
      expect(
        (await send(vehicle ? "venue" : "vehicle", signLineBody(body, secret))).statusCode
      ).toBe(400);
      expect(
        (
          await send(
            vehicle ? "venue" : "vehicle",
            signLineBody(
              body,
              vehicle ? env.BOOKING_VENUE_CHANNEL_SECRET : env.BOOKING_VEHICLE_CHANNEL_SECRET
            )
          )
        ).statusCode
      ).toBe(400);
      expect((await send(profile, signLineBody(body, secret))).statusCode).toBe(200);
      expect(forward).toHaveBeenLastCalledWith(
        expect.stringMatching(new RegExp("/api/line/webhook/booking-" + profile + "$")),
        expect.objectContaining({ body: Uint8Array.from(body), redirect: "error" })
      );
    }
    expect(forward).toHaveBeenCalledTimes(2);
    await app.close();
  });
  it("stays dark separately and rejects mixed identities", () => {
    expect(loadBookingRelays({}, [])).toEqual([]);
    expect(() =>
      loadBookingRelays({ ...env, BOOKING_VENUE_BOT_ID: env.BOOKING_VEHICLE_BOT_ID }, [])
    ).toThrow();
    expect(() => loadBookingRelays(env, [env.BOOKING_VEHICLE_CHANNEL_SECRET])).toThrow();
  });
});
