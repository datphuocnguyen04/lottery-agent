// Run: node --test test/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { drawIsOver, lookup } from "../lib/lookup.ts";
import type { Ticket } from "../lib/tickets.ts";

const step = <T>(_name: string, run: () => Promise<T>) => run();
const ticket = (numbers: string): Ticket => ({ game: "south", province: "hochiminh", numbers, code: "", drawDate: "2026-12-21" });

test("Only finished draws are checked at once", () => {
  assert.equal(drawIsOver("2026-12-21", "2026-12-23", "11:00"), true);
  assert.equal(drawIsOver("2026-12-23", "2026-12-23", "19:29"), false);
  assert.equal(drawIsOver("2026-12-23", "2026-12-23", "19:30"), true);
  assert.equal(drawIsOver("2026-12-24", "2026-12-23", "23:59"), false);
});

test("Sources down or broken: pending, never 'no prize'", async () => {
  const tickets = [ticket("328812"), { ...ticket("5 12 23 30 38 44"), game: "mega" as const, province: "" }];
  for (const download of [async () => "", async () => Promise.reject(new Error("down"))]) {
    assert.deepEqual((await lookup(tickets, step, download)).map((o) => o.status), ["pending", "pending"]);
  }
});

test("Tickets for one draw share one download", async () => {
  const urls: string[] = [];
  await lookup([ticket("328812"), ticket("111111")], step, async (u) => (urls.push(u), ""));
  assert.equal(urls.length, 3); // Minh Ngọc, and the page and feed of xskt.com.vn
});
