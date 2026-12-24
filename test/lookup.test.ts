// Run: node --test test/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { drawIsOver, lookup } from "../lib/lookup.ts";
import { linksFor } from "../lib/sources.ts";
import type { Ticket } from "../lib/tickets.ts";

const ticket = (numbers: string): Ticket => ({ game: "south", province: "hochiminh", numbers, code: "", drawDate: "2026-12-21" });

test("Only finished draws are checked at once", () => {
  assert.equal(drawIsOver("2026-12-21", "2026-12-23", "11:00"), true);
  assert.equal(drawIsOver("2026-12-23", "2026-12-23", "18:59"), false);
  assert.equal(drawIsOver("2026-12-23", "2026-12-23", "19:00"), true);
  assert.equal(drawIsOver("2026-12-24", "2026-12-23", "23:59"), false);
});

test("Sources down or broken: pending, never 'no prize'", async () => {
  const tickets = [ticket("328812"), { ...ticket("5 12 23 30 38 44"), game: "mega" as const, province: "" }];
  for (const download of [async () => "", async () => Promise.reject(new Error("down"))]) {
    assert.deepEqual((await lookup(tickets, download)).map((o) => o.status), ["pending", "pending"]);
  }
});

test("Tickets for one draw share one download", async () => {
  const urls: string[] = [];
  await lookup([ticket("328812"), ticket("111111")], async (u) => (urls.push(u), ""));
  assert.equal(urls.length, 3); // Minh Ngọc, and the page and feed of xskt.com.vn
});

test("Sites that do not answer are named as the reason, not a result that is late", async () => {
  const mega: Ticket = { game: "mega", province: "", numbers: "1 2 3 4 5 6", code: "", drawDate: "2026-12-20" };
  const reasons = async (answer: string) =>
    (await lookup([ticket("328812"), mega], async () => answer)).map((o) => o.status === "pending" && o.reason);
  assert.deepEqual(await reasons(""), ["unreachable", "unreachable"]);
  assert.deepEqual(await reasons("<html>nothing yet</html>"), ["unpublished", "unpublished"]);
});

test("Links: every draw once, with the pages that were read for it", async () => {
  const urls: string[] = [];
  const danang: Ticket = { ...ticket("123456"), game: "central", province: "danang", drawDate: "2027-01-02" };
  const north: Ticket = { ...ticket("47422"), game: "north", province: "" };
  const tickets = [ticket("328812"), danang, ticket("111111"), north];
  await lookup(tickets, async (u) => (urls.push(u), ""));
  const links = linksFor(tickets);
  assert.deepEqual(links, [
    "XSMN 21/12/2026", "https://www.minhngoc.net/ket-qua-xo-so/mien-nam/21-12-2026.html", "https://xskt.com.vn/xsmn/ngay-21-12-2026",
    "XSMT 02/01/2027", "https://www.minhngoc.net/ket-qua-xo-so/mien-trung/02-01-2027.html", "https://xskt.com.vn/xsmt/ngay-2-1-2027",
    "XSMB 21/12/2026", "https://www.minhngoc.net/ket-qua-xo-so/mien-bac/21-12-2026.html", "https://xskt.com.vn/xsmb/ngay-21-12-2026",
  ]);
  for (const link of links.filter((l) => l.startsWith("https"))) assert.ok(urls.includes(link), link);
});

test("Links: Mega and Power lead to pages made for reading, not to the file the numbers come from", () => {
  const vietlott = (game: "mega" | "power", drawDate: string) => linksFor([{ ...ticket("1 2 3 4 5 6"), game, province: "", drawDate }]);
  assert.deepEqual(vietlott("mega", "2027-01-03"), [
    "Mega 6/45 03/01/2027", "https://www.minhngoc.net/ket-qua-xo-so/dien-toan-vietlott/mega-6x45/03-01-2027.html",
    "https://vietlott.vn/vi/san-pham/mega-6-45/ket-qua.html",
  ]);
  assert.deepEqual(vietlott("power", "2026-12-22"), [
    "Power 6/55 22/12/2026", "https://www.minhngoc.net/ket-qua-xo-so/dien-toan-vietlott/power-6x55/22-12-2026.html",
    "https://vietlott.vn/vi/san-pham/power-6-55/ket-qua.html",
  ]);
});
