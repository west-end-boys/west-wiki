import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CONTEXT_HEADERS, type EntityId } from "@west-wiki/contract";

import { ADMINISTRATOR, fact, GM, place, PLAYER, retraction, TestKb } from "../test-support.js";
import { createKbApp } from "./create-kb-app.js";
import { listen } from "./listen.js";

type Loose = Record<string, unknown>;
type Headers = Record<string, string>;

const headersFor = (context?: string, tier?: string, userId?: string): Headers => ({
  ...(context !== undefined && { [CONTEXT_HEADERS.context]: context }),
  ...(tier !== undefined && { [CONTEXT_HEADERS.viewerTier]: tier }),
  ...(userId !== undefined && { [CONTEXT_HEADERS.viewerUserId]: userId }),
});
const AS_SYSTEM = headersFor("system");
const AS_ANONYMOUS = headersFor("viewer", "ANONYMOUS");
const AS_PLAYER = headersFor("viewer", PLAYER.tier, PLAYER.userId);
const AS_GM = headersFor("viewer", GM.tier, GM.userId);

describe("the KB over HTTP", () => {
  let kb: TestKb;
  let server: Server;
  let url: string;
  let onFault: ReturnType<typeof vi.fn<(error: unknown) => void>>;

  beforeEach(async () => {
    kb = new TestKb();
    onFault = vi.fn<(error: unknown) => void>();
    server = await listen(createKbApp(kb.log, { onFault }), 0);
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
    await kb.log.close();
  });

  const get = async (path: string, headers: Headers = AS_SYSTEM) => {
    const response = await fetch(url + path, { headers });
    return { status: response.status, body: (await response.json()) as Loose };
  };
  const post = async (body: unknown, headers: Headers = {}) => {
    const response = await fetch(`${url}/batches`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Loose };
  };
  const rename = (id: EntityId, more: Loose = {}) => ({
    idempotencyKey: "rename",
    actor: PLAYER,
    source: { type: "APP_WORKFLOW", ref: "edit-character" },
    entries: [fact(id, "character.name", { name: "Tordek Ironhand" })],
    ...more,
  });
  const importPlaces = () =>
    kb.record(
      ADMINISTRATOR,
      "IMPORT",
      place("region", "myre"),
      fact("myre", "region.name", { name: "Myre Swamp" }),
      place("location", "lair", "GM_ONLY"),
      fact("lair", "location.name", { name: "The Lair" }),
      fact("lair", "location.kind", { kind: "point-of-interest" }),
      fact("lair", "location.position", { hex: { column: 1, row: 2 }, regionId: "myre" }),
    );

  describe("POST /batches", () => {
    it("records a batch, and gives a repeat the same result with 200", async () => {
      const id = await kb.createCharacter();

      const first = await post(rename(id));
      const again = await post(rename(id));

      expect(first).toMatchObject({ status: 201, body: { entries: [{}], created: {} } });
      expect(again).toEqual({ status: 200, body: first.body });
    });

    it("answers each rejection with its status and body", async () => {
      const id = await kb.createCharacter();
      const reasonFor = async (batch: Loose) => {
        const { status, body } = await post(batch);
        return [status, body.reason];
      };

      expect(await reasonFor(rename(id, { entries: [] }))).toEqual([422, "INVALID_ENTRY"]);
      expect(await reasonFor(rename("nobody"))).toEqual([404, "UNKNOWN_ENTITY"]);
      expect(await reasonFor(rename(id, { source: { type: "GM_ACTION" } }))).toEqual([
        403,
        "NOT_AUTHORIZED",
      ]);
      expect(await post(rename(id, { expectedVersions: { [id]: 0 } }))).toEqual({
        status: 409,
        body: {
          reason: "VERSION_CONFLICT",
          message: expect.any(String),
          details: { entityId: id, expectedVersion: 0, actualVersion: 2 },
        },
      });
      await post(rename(id));
      expect(await reasonFor(rename(id, { actor: GM }))).toEqual([409, "IDEMPOTENCY_MISMATCH"]);
    });

    it("says which entry was at fault", async () => {
      expect((await post(rename("nobody"))).body).toMatchObject({ entryIndex: 0 });
    });

    it.each(["text/plain", "application/x-www-form-urlencoded", "multipart/form-data"])(
      "takes JSON only, not %s",
      async (type) => {
        const id = await kb.createCharacter();

        expect((await post(rename(id), { "Content-Type": type })).status).toBe(415);
        expect(await kb.log.readEntity(id)).toHaveLength(2);
      },
    );

    it("refuses a body that is not valid JSON, or not there", async () => {
      expect((await post("{")).status).toBe(400);
      expect((await fetch(`${url}/batches`, { method: "POST" })).status).toBe(415);
    });
  });

  describe("reads", () => {
    it("serves a character, and those an owner has", async () => {
      const id = await kb.createCharacter();

      expect(await get(`/characters/${id}`)).toMatchObject({ status: 200, body: { id } });
      expect(await get("/characters?ownerUserId=player-1")).toMatchObject({
        status: 200,
        body: [{ id }],
      });
      expect(await get("/characters?ownerUserId=player-2")).toEqual({ status: 200, body: [] });
    });

    it("will not list characters without knowing whose", async () => {
      expect((await get("/characters")).status).toBe(400);
      expect((await get("/characters?ownerUserId=")).status).toBe(400);
      expect((await get("/characters?ownerUserId=a&ownerUserId=b")).status).toBe(400);
    });

    it("serves locations and regions", async () => {
      await importPlaces();

      expect(await get("/locations/lair")).toMatchObject({ status: 200, body: { id: "lair" } });
      expect(await get("/locations")).toMatchObject({ status: 200, body: [{ id: "lair" }] });
      expect(await get("/regions")).toMatchObject({ status: 200, body: [{ id: "myre" }] });
    });

    it("serves an entity's history", async () => {
      const id = await kb.createCharacter();

      expect(await get(`/entities/${id}/history`)).toMatchObject({
        status: 200,
        body: [{ kind: "EntityCreated" }, { factType: "character.name" }],
      });
    });

    it("resolves each for the context in its headers", async () => {
      const draft = await kb.createCharacter("OWNER");
      await importPlaces();
      const statuses = async (path: string) =>
        Promise.all(
          [AS_SYSTEM, AS_PLAYER, AS_GM, AS_ANONYMOUS].map(
            async (headers) => (await get(path, headers)).status,
          ),
        );

      expect(await statuses(`/characters/${draft}`)).toEqual([200, 200, 404, 404]);
      expect(await statuses(`/entities/${draft}/history`)).toEqual([200, 200, 404, 404]);
      expect(await statuses("/locations/lair")).toEqual([200, 404, 200, 404]);
      expect((await get("/locations", AS_PLAYER)).body).toEqual([]);
    });

    it("answers for a hidden entity exactly as for a missing one", async () => {
      const draft = await kb.createCharacter("OWNER");
      await importPlaces();
      const answer = async (path: string) => {
        const response = await fetch(url + path, { headers: AS_ANONYMOUS });
        const headers = Object.fromEntries(response.headers);
        delete headers.date;
        return { status: response.status, headers, body: await response.text() };
      };

      expect(await answer(`/characters/${draft}`)).toEqual(await answer("/characters/nobody"));
      expect(await answer(`/entities/${draft}/history`)).toEqual(
        await answer("/entities/nobody/history"),
      );
      expect(await answer("/locations/lair")).toEqual(await answer("/locations/nowhere"));
    });
  });

  describe("the read context", () => {
    it.each<[string, Headers]>([
      ["missing", {}],
      ["unknown", headersFor("admin")],
      ["in the wrong case", headersFor("SYSTEM")],
      ["a viewer with no tier", headersFor("viewer")],
      ["a viewer of unknown tier", headersFor("viewer", "OWNER", "player-1")],
      ["a member with no id", headersFor("viewer", "PLAYER")],
      ["a member with a blank id", headersFor("viewer", "PLAYER", " ")],
      ["an anonymous viewer with an id", headersFor("viewer", "ANONYMOUS", "player-1")],
      ["the system with a tier", headersFor("system", "PLAYER")],
      ["the system with an id", headersFor("system", undefined, "player-1")],
      ["only a tier and an id", headersFor(undefined, "GM", "gm-1")],
    ])("is refused when %s, on every read", async (_, headers) => {
      await importPlaces();
      const id = await kb.createCharacter("PUBLIC");

      for (const path of [
        `/characters/${id}`,
        "/characters?ownerUserId=player-1",
        "/locations",
        "/locations/lair",
        "/regions",
        `/entities/${id}/history`,
      ]) {
        const { status, body } = await get(path, headers);
        expect(status, path).toBe(400);
        expect(JSON.stringify(body), path).not.toMatch(/Tordek|lair|myre/i);
      }
    });

    it("is refused when a header is given twice", async () => {
      const status = await rawGet("/regions", {
        [CONTEXT_HEADERS.context]: "viewer",
        [CONTEXT_HEADERS.viewerTier]: "PLAYER",
        [CONTEXT_HEADERS.viewerUserId]: ["player-1", "player-2"],
      });

      expect(status).toBe(400);
    });
  });

  /** Unlike fetch, can send any Host, and one header twice. */
  const rawGet = (path: string, headers: Record<string, string | string[]>, to = url) =>
    new Promise<number | undefined>((resolve, reject) => {
      request(to + path, { headers }, (response) => {
        response.resume();
        resolve(response.statusCode);
      })
        .on("error", reject)
        .end();
    });

  describe("who may connect", () => {
    it("is only this machine: the server listens on 127.0.0.1", () => {
      expect(server.address()).toMatchObject({ address: "127.0.0.1" });
    });

    /** Serve as if every connection came from this address. */
    const statusFrom = async (remoteAddress: string | undefined) => {
      const app = createKbApp(kb.log);
      const outer = createServer((incoming, outgoing) => {
        Object.defineProperty(incoming.socket, "remoteAddress", { value: remoteAddress });
        app(incoming, outgoing);
      });
      await new Promise<void>((resolve) => outer.listen(0, "127.0.0.1", resolve));
      const { port } = outer.address() as AddressInfo;
      try {
        return await rawGet("/regions", AS_SYSTEM, `http://127.0.0.1:${port}`);
      } finally {
        await new Promise((resolve) => outer.close(resolve));
      }
    };

    it.each(["127.0.0.1", "127.8.9.10", "::1", "::ffff:127.0.0.1"])(
      "includes the loopback address %s",
      async (address) => {
        expect(await statusFrom(address)).toBe(200);
      },
    );

    it.each(["192.168.1.5", "172.17.0.1", "::ffff:10.0.0.1", "fe80::1", "1270.0.0.1", undefined])(
      "does not include %s",
      async (address) => {
        expect(await statusFrom(address)).toBe(403);
      },
    );

    it("excludes a web page whose own domain was pointed at this machine", async () => {
      const port = (server.address() as AddressInfo).port;

      expect(await rawGet("/regions", { ...AS_SYSTEM, Host: `evil.example:${port}` })).toBe(403);
      expect(await rawGet("/regions", { ...AS_SYSTEM, Host: `localhost:${port}` })).toBe(200);
      expect(await rawGet("/regions", { ...AS_SYSTEM, Host: `[::1]:${port}` })).toBe(200);
    });

    it("gives no web page permission to read or preflight", async () => {
      const response = await fetch(`${url}/regions`, {
        method: "OPTIONS",
        headers: { Origin: "http://localhost:5173", "Access-Control-Request-Method": "GET" },
      });

      expect([...response.headers.keys()].filter((name) => name.startsWith("access-control"))).toEqual(
        [],
      );
    });
  });

  it("reports a fault to the operator, and nothing about it to the caller", async () => {
    const fault = new Error("disk I/O error at /secret/path");
    vi.spyOn(kb.log, "readEntitiesOfType").mockRejectedValue(fault);

    const { status, body } = await get("/regions");

    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toMatch(/disk|secret/);
    expect(onFault).toHaveBeenCalledWith(fault);
  });

  it("does not report a caller's mistakes as faults", async () => {
    await post("{");
    await post(rename("nobody"));
    await get("/regions", {});
    expect((await get("/no-such-route")).status).toBe(404);
    expect((await get("/characters/%E0%A4%A")).status).toBe(400);

    expect(onFault).not.toHaveBeenCalled();
  });

  it("answers a retraction like any other batch", async () => {
    const id = await kb.createCharacter();
    const { body } = await post(rename(id));
    const [{ entryId }] = body.entries as [{ entryId: string }];

    const { status } = await post(
      rename(id, { idempotencyKey: "undo", entries: [retraction(id, entryId)] }),
    );

    expect(status).toBe(201);
    expect((await get(`/characters/${id}`)).body).toMatchObject({ name: { value: "Tordek" } });
  });
});
