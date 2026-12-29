import { describe, expect, it } from "vitest";
import request from "supertest";

import { campaign, routeTest } from "../test-support.js";

describe("GET /items", () => {
  it("serves the catalog to an anonymous viewer", async () => {
    // The catalog is rulebook reference data with nothing private in it, so
    // it needs no session. This is the first route in the application to
    // answer an unauthenticated request at all - every other one is behind
    // the auth middleware, which 401s without a valid session.
    const { app } = await routeTest();

    const response = await request(app).get("/items");

    expect(response.status).toBe(200);
    expect(response.body.gameSystem).toBe("shadowdark");
    expect(response.body.items.length).toBeGreaterThan(30);
  });

  it("serves the same catalog to a member", async () => {
    const { app, authHeader } = await routeTest();

    const anonymous = await request(app).get("/items");
    const member = await request(app).get("/items").set("Authorization", authHeader);

    expect(member.status).toBe(200);
    expect(member.body).toEqual(anonymous.body);
  });

  it("serves entries the sheet can count slots with", async () => {
    const { app } = await routeTest();

    const response = await request(app).get("/items");
    const chainmail = response.body.items.find(
      (item: { id: string }) => item.id === "chainmail",
    );

    expect(chainmail).toMatchObject({ name: "Chainmail", slots: 2, costCp: 6000 });
  });

  it("serves the catalog of the campaign's game system", async () => {
    const { app } = await routeTest();

    const response = await request(app).get("/items");

    expect(response.body.gameSystem).toBe(campaign.gameSystem);
  });

  it("does not accept writes", async () => {
    const { app } = await routeTest();

    const response = await request(app).post("/items").send({ id: "sword-of-plot" });

    expect(response.status).toBeGreaterThanOrEqual(400);
  });
});
