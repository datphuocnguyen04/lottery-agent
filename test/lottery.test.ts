// Run: node --test test/lottery.test.ts
// Expected values are typed by hand from the saved results in fixtures/ and the official prize tables.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildReport, checkTraditional, checkVietlott, isComplete, mergeDraws, parseMinhNgoc, parsePage, parseRss, parseVietlott, type Outcome,
} from "../lib/results.ts";
import { TEXTS } from "../lib/texts/index.ts";
import {
  addDays, describeLot, exampleDates, keepUntil, parseTicketLine, parseTypedLine, provinceKey, regionCode, vietnamClock, type Region, type Ticket,
} from "../lib/tickets.ts";

const read = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");
const TODAY = "2026-12-23";
const { en, vi } = TEXTS;
const south = { draws: parseRss(read("mien-nam-xsmn.rss"), "south", "2026-12-22"), conflicts: [], oneSite: [], unsettled: false };
const north = { draws: parseRss(read("mien-bac-xsmb.rss"), "north", "2026-12-22"), conflicts: [], oneSite: [], unsettled: false };

const ticket = (line: string): Ticket => {
  const r = parseTicketLine(line, TODAY);
  if ("error" in r) throw new Error(`${line}: ${r.error(en)}`);
  return r.ticket;
};
/** What a typed line is read as: one short text per ticket or mistake. */
const typed = (line: string) =>
  parseTypedLine(line, TODAY).map(({ text, parsed }) => ("error" in parsed ? `${text}: ${parsed.error(en)}` : describeLot(parsed)));
const amounts = (o: Outcome) => (o.status === "won" ? o.prizes.map((p) => p.amount) : o.status);
const bt = (n: string) => amounts(checkTraditional(ticket(`Bến Tre ${n} 22/12`), south));
const mb = (n: string, data = north) => amounts(checkTraditional(ticket(`Miền Bắc ${n} 22/12`), data));

test("South: every prize level, Bến Tre 22/12/2026", () => {
  assert.deepEqual(bt("776550"), [2_000_000_000]);
  assert.deepEqual(bt("176550"), [50_000_000]); // first digit wrong
  assert.deepEqual(bt("776551"), [6_000_000]); // last digit wrong
  assert.deepEqual(bt("716550"), [6_000_000]); // second digit wrong
  assert.deepEqual(bt("118984"), [30_000_000]);
  assert.deepEqual(bt("143274"), [15_000_000]);
  assert.deepEqual(bt("197822"), [10_000_000]);
  assert.deepEqual(bt("146537"), [10_000_000]);
  assert.deepEqual(bt("149050"), [3_000_000]);
  assert.deepEqual(bt("110652"), [1_000_000]);
  assert.deepEqual(bt("110578"), [400_000]);
  assert.deepEqual(bt("111395"), [200_000]); // 7th prize is 395, not the feed's glued 3958
  assert.deepEqual(bt("111161"), [100_000]);
  assert.equal(bt("111111"), "lost");
  assert.equal(bt("113958"), "lost"); // would "win" if the glued line were read literally
  assert.equal(bt("176551"), "lost"); // two digits wrong
});

test("South: one ticket can win several prizes", () => {
  const draws = structuredClone(south.draws);
  draws.bentre.levels["8"] = ["50"];
  draws.bentre.levels["7"] = ["550"];
  const o = checkTraditional(ticket("Bến Tre 776550 22/12"), { draws, conflicts: [], oneSite: [], unsettled: false });
  assert.deepEqual(amounts(o), [2_000_000_000, 200_000, 100_000]);
  assert.equal(o.status === "won" && o.total, 2_000_300_000);
});

test("North: every prize level, 22/12/2026", () => {
  assert.deepEqual(mb("24804"), [10_000_000]);
  assert.deepEqual(mb("91823"), [5_000_000]);
  assert.deepEqual(mb("00866"), [1_000_000]);
  assert.deepEqual(mb("18814"), [400_000]);
  assert.deepEqual(mb("17121"), [200_000]);
  assert.deepEqual(mb("11714"), [100_000]);
  assert.deepEqual(mb("11193"), [40_000]);
  assert.deepEqual(mb("11122"), [40_000]); // consolation: last two of 47422
  assert.equal(mb("11111"), "lost");
  assert.deepEqual(mb("19346"), [1_000_000, 40_000]); // 3rd prize and 7th prize 46
});

test("North: the special prize depends on the serial code", () => {
  const withCodes = { draws: { north: { ...north.draws.north, codes: ["1", "4", "8", "10", "11", "13"] } }, conflicts: [], oneSite: [], unsettled: false };
  assert.deepEqual(mb("47422 mã 8", withCodes), [500_000_000]);
  assert.deepEqual(mb("47422 mã 08", withCodes), [500_000_000]);
  assert.deepEqual(mb("47422 mã 2", withCodes), [25_000_000]);
  assert.deepEqual(mb("47422", withCodes), [null]); // no code on the ticket: ask the user to look
  assert.deepEqual(mb("47422 mã 8"), [null]); // codes not published
});

test("Vietlott: every prize level", () => {
  const mega = parseVietlott(read("power645.jsonl"), "mega"); // 20/12: 8 13 16 33 36 43
  const power = parseVietlott(read("power655.jsonl"), "power"); // 22/12: 5 18 19 21 44 45 + 34
  const m = (n: string) => amounts(checkVietlott(ticket(`Mega ${n} 20/12`), mega));
  const p = (n: string) => amounts(checkVietlott(ticket(`Power 6/55 ${n} 22/12`), power));
  assert.deepEqual(m("8 13 16 33 36 43"), [null]);
  assert.deepEqual(m("8 13 16 33 36 1"), [10_000_000]);
  assert.deepEqual(m("8 13 16 33 1 2"), [300_000]);
  assert.deepEqual(m("8 13 16 1 2 3"), [30_000]);
  assert.equal(m("8 13 1 2 3 4"), "lost");
  assert.deepEqual(p("45 44 21 19 18 5"), [null]);
  const j2 = checkVietlott(ticket("Power 5 18 19 21 44 34 22/12"), power);
  assert.equal(j2.status === "won" && j2.prizes[0].name, "jackpot2");
  assert.deepEqual(p("5 18 19 21 44 1"), [40_000_000]);
  assert.deepEqual(p("5 18 19 21 1 34"), [500_000]); // special number does not help below Jackpot 2
  assert.deepEqual(p("5 18 19 1 2 34"), [50_000]);
  assert.equal(p("5 18 1 2 3 34"), "lost");
  assert.equal(checkVietlott(ticket("Power 1 2 3 4 5 6 24/12"), power).status, "pending");
});

test("Site faults: a wrong or old draw is never used", () => {
  const page = read("page-xsmb-20-12-2026.html"); // titled 20/12, holds 16/12
  assert.deepEqual(parsePage(page, "north", "2026-12-20"), {});
  assert.equal(parsePage(page, "north", "2026-12-16").north.levels.DB[0], "41379");
  const feed = read("mien-nam-xsmn.rss"); // holds an item from 29/9/2025
  assert.deepEqual(parseRss(feed, "south", "2026-09-29"), {});
  assert.equal(parseRss(feed, "south", "2025-09-29").camau.levels.DB[0], "814605");
  for (const f of ["page-xsmn-today-before-draw.html", "page-future.html"]) {
    assert.deepEqual(parsePage(read(f), "south", TODAY), {});
  }
});

test("Page and feed agree wherever both have a draw", () => {
  const same = (region: Region, page: string, feed: string, date: string, keys: string[]) => {
    const a = parsePage(read(page), region, date);
    const b = parseRss(read(feed), region, date);
    assert.deepEqual(Object.keys(a).sort(), keys);
    assert.deepEqual(Object.keys(b).sort(), keys);
    assert.deepEqual(mergeDraws({ minhNgoc: {}, page: a, feed: b }, region).conflicts, []);
  };
  same("south", "page-xsmn-22-12-2026.html", "mien-nam-xsmn.rss", "2026-12-22", ["baclieu", "bentre", "vungtau"]);
  same("north", "page-xsmb-20-12-2026.html", "mien-bac-xsmb.rss", "2026-12-16", ["north"]);
});

test("Pages use other province spellings", () => {
  assert.equal(provinceKey("dack-lac"), "daklak"); // xskt.com.vn page for 22/12/2026
  assert.deepEqual(Object.keys(parsePage(read("page-xsmn-20-12-2026.html"), "south", "2026-12-20")).sort(), ["kiengiang", "lamdong", "tiengiang"]);
  assert.deepEqual(Object.keys(parsePage(read("page-xsmt-19-12-2026.html"), "central", "2026-12-19")).sort(), ["daknong", "danang", "quangngai"]);
  assert.deepEqual(Object.keys(parsePage(read("page-xsmt-20-12-2026.html"), "central", "2026-12-20")).sort(), ["khanhhoa", "kontum", "thuathienhue"]);
});

test("Missing, partial or conflicting results never say 'no prize'", () => {
  const t = ticket("Bến Tre 111111 22/12");
  assert.equal(checkTraditional(t, { draws: {}, conflicts: [], oneSite: [], unsettled: false }).status, "pending");
  const half = structuredClone(south.draws.bentre);
  half.levels["4"].pop();
  assert.equal(isComplete(half, "south"), false);
  const other = structuredClone(south.draws);
  other.bentre.levels.DB = ["111111"];
  assert.equal(checkTraditional(t, mergeDraws({ minhNgoc: {}, page: south.draws, feed: other }, "south")).status, "pending");
  assert.equal(checkTraditional(ticket("Cà Mau 111111 22/12"), south).status, "no-draw"); // draws on Mondays
  // One province still drawing, or an unknown spelling: wait instead of closing the ticket.
  const { bentre: _gone, ...others } = south.draws;
  assert.equal(checkTraditional(t, mergeDraws({ minhNgoc: {}, page: { ...others, bentre: half }, feed: {} }, "south")).status, "pending");
  assert.equal(checkTraditional(t, mergeDraws({ minhNgoc: {}, page: { ...others, "?ben-tree": south.draws.bentre }, feed: {} }, "south")).status, "pending");
});

test("Ticket messages", () => {
  assert.deepEqual(ticket("bến tre 776550 29/12"), { game: "south", province: "bentre", numbers: "776550", code: "", drawDate: "2026-12-29" });
  assert.equal(ticket("ben tre 012345").numbers, "012345"); // keeps the leading zero
  assert.equal(ticket("ben tre 012345").drawDate, TODAY);
  assert.equal(ticket("TP.HCM 123456 2/1").drawDate, "2027-01-02"); // next year
  assert.equal(ticket("Đà Lạt 123456 20/12").province, "lamdong");
  assert.equal(ticket("Huế 123456 20/12/26").province, "thuathienhue");
  assert.equal(ticket("Mega 6/45 05-12-23-30-38-44 30/12").numbers, "5 12 23 30 38 44");
  assert.deepEqual(ticket("MB 47422 ký hiệu 8 22/12").code, "8");
  for (const bad of ["hello", "Bến Tre 77655 22/12", "Bến Tre 776550 31/2", "Mega 1 2 3 4 5 30/12", "Mega 1 2 3 4 5 46 30/12",
    "Mega 1 1 2 3 4 5 30/12", "Mega 1 2 3 4 5 6 29/12", "Atlantis 123456", "123456", "Miền Bắc 474221", "Bến Tre 776550 123456"]) {
    assert.ok("error" in parseTicketLine(bad, TODAY), bad);
  }
});

test("Commas: several tickets in one line, where one place or a date at the end counts for all", () => {
  const twoPlaces = ["Bến Tre 776550, 22/12/2026", "Vũng Tàu 504129, 22/12/2026"];
  for (const line of ["Bến Tre 776550 22/12, Vũng Tàu 504129 22/12", "Bến Tre 776550,Vũng Tàu 504129 22/12,"]) assert.deepEqual(typed(line), twoPlaces, line);
  const onePlace = ["Bến Tre 776550, 22/12/2026 (×2)", "Bến Tre 776551, 22/12/2026"];
  for (const line of ["Bến Tre 776550 x2, 776551 22/12", "776550 x2, 776551 Bến Tre 22/12", "Đài Bến Tre, 776550, x2, 776551, ngày 22/12"]) {
    assert.deepEqual(typed(line), onePlace, line);
  }
  assert.deepEqual(typed("Bến Tre 776550, Vũng Tàu 504129"), ["Bến Tre 776550, 23/12/2026", "Vũng Tàu 504129, 23/12/2026"]); // no date means today
  assert.deepEqual(typed("Mega 8, 13, 16, 33, 36, 43 20/12, Power 6/55 5,18,19,21,44,45 22/12"), [
    "Mega 6/45 8 13 16 33 36 43, 20/12/2026",
    "Power 6/55 5 18 19 21 44 45, 22/12/2026",
  ]);
  const codes = "XSMB 47422 mã 8, 47423, mã 12 22/12";
  for (const line of [codes, codes.normalize("NFD")]) assert.deepEqual(typed(line), ["Miền Bắc 47422 mã 8, 22/12/2026", "Miền Bắc 47423 mã 12, 22/12/2026"]);
});

test("Commas: an unclear place or date is never guessed", () => {
  const noDate = "please add the date, or write one date at the end of the line";
  assert.deepEqual(typed("Bến Tre 776550 22/12, Vũng Tàu 504129"), ["Bến Tre 776550, 22/12/2026", `Vũng Tàu 504129: ${noDate}`]);
  assert.deepEqual(typed("Bến Tre 776550, Đà Nẵng 123456 23/12, Vũng Tàu 504129 22/12"), [
    `Bến Tre 776550: ${noDate}`, "Đà Nẵng 123456, 23/12/2026", "Vũng Tàu 504129, 22/12/2026",
  ]);
  assert.deepEqual(typed("Bến Tre 776550, 776551, Vũng Tàu 504129 22/12"), [
    "Bến Tre 776550, 22/12/2026", "776551: please add the province", "Vũng Tàu 504129, 22/12/2026",
  ]);
  assert.deepEqual(typed("Bến Tre 776550, Bến Tre 776551, Vũng Tàu 22/12"), [
    "Bến Tre 776550, 22/12/2026", "Bến Tre 776551, 22/12/2026", "Vũng Tàu 22/12: I found no ticket number",
  ]);
});

test("Commas inside one ticket still mean one ticket", () => {
  for (const line of ["Bến Tre, 776550, 22/12", "776550, Bến Tre, 22/12", "Bến Tre 776550 x1, 22/12", "x1, Bến Tre 776550 22/12"]) {
    assert.deepEqual(typed(line), ["Bến Tre 776550, 22/12/2026"], line);
  }
  assert.deepEqual(typed("Mega 8, 13, 16, 33, 36, 43, 20/12"), ["Mega 6/45 8 13 16 33 36 43, 20/12/2026"]);
  assert.deepEqual(typed("Mega 8, 13, 16, 33, 36, 20/12"), ["Mega 8, 13, 16, 33, 36, 20/12: a Mega 6/45 ticket needs 6 numbers, I found 5"]);
});

test("Every example can be copied on any day: it names a coming draw, in both languages", () => {
  const guides = [en, vi].flatMap(({ help, guide }) => [help, guide.pages.vietlott.text]);
  for (let day = 0; day < 2 * 365; day++) {
    const today = addDays(TODAY, day);
    const examples = guides.flatMap((guide) => guide(exampleDates(today)).split("\n")).filter((line) => /\d\d\/\d\d$/.test(line));
    assert.equal(examples.length, 18);
    for (const { parsed } of examples.flatMap((line) => parseTypedLine(line, today))) {
      if ("error" in parsed) assert.fail(`${today}: ${parsed.error(en)}`);
      const { drawDate } = parsed.ticket;
      assert.ok(drawDate >= today && drawDate <= addDays(today, 7), `${today}: ${drawDate}`);
    }
  }
  assert.deepEqual(exampleDates("2026-12-22"), { tuesday: "22/12", wednesday: "23/12" });
  assert.deepEqual(exampleDates("2026-12-23"), { tuesday: "29/12", wednesday: "30/12" });
});

test("Report wording and Vietnam date", () => {
  const items = ["Bến Tre 776550 22/12", "Bến Tre 111111 22/12"].map((l) => ({ ticket: ticket(l), quantity: 1, outcome: checkTraditional(ticket(l), south) }));
  items.push({ ticket: ticket("Bến Tre 222222 29/12"), quantity: 1, outcome: { status: "pending", reason: "unpublished" } });
  const text = buildReport(items, en);
  assert.match(text, /YOU WON\n\nBến Tre 776550, 22\/12\/2026\n• Special prize \(Đặc biệt\): 2,000,000,000 VND/);
  assert.match(text, /No prize:\n• Bến Tre 111111/);
  assert.match(text, /No result yet, I will check again:\n• Bến Tre 222222/);
  assert.match(text, /\n\n🔗 Check again yourself:\nXSMN 22\/12\/2026\nhttps:[^\n]+\nhttps:[^\n]+\nXSMN 29\/12\/2026\nhttps:[^\n]+\nhttps:[^\n]+$/);
  const vietnamese = buildReport(items, vi);
  assert.match(vietnamese, /^🎉 BẠN ĐÃ TRÚNG SỐ\n\nBến Tre 776550, 22\/12\/2026\n• Giải đặc biệt: 2\.000\.000\.000 đồng\n/);
  assert.match(vietnamese, /Không trúng:\n• Bến Tre 111111[^]*mình sẽ dò lại:\n• Bến Tre 222222[^\n]* \(kết quả chưa được công bố\)/);
  assert.deepEqual(vietnamese.match(/https:.*/g), text.match(/https:.*/g));
  assert.deepEqual(vietnamClock(new Date("2026-12-23T18:00:00Z")), { today: "2026-12-24", time: "01:00" });
});

test("Minh Ngọc: read by its own dates, and matches the other site", () => {
  const mn = read("minhngoc-mien-nam-22-12-2026.html"); // holds 16/12 to 22/12
  const bac = read("minhngoc-mien-bac-22-12-2026.html");
  const trung = read("minhngoc-mien-trung-22-12-2026.html");
  assert.equal(parseMinhNgoc(mn, "south", "2026-12-21").hochiminh.levels.DB[0], "713256");
  assert.deepEqual(parseMinhNgoc(mn, "south", "2026-12-23"), {});
  assert.deepEqual(parseMinhNgoc(mn, "south", "2025-12-22"), {});
  const same = (region: Region, page: string, feed: string, html: string, date: string) => {
    const minhNgoc = parseMinhNgoc(html, region, date);
    const merged = mergeDraws({ minhNgoc, page: parsePage(read(page), region, date), feed: parseRss(read(feed), region, date) }, region);
    assert.ok(Object.keys(minhNgoc).length > 0);
    assert.deepEqual(Object.keys(merged.draws).sort(), Object.keys(minhNgoc).sort());
    assert.deepEqual([merged.conflicts, merged.oneSite, merged.unsettled], [[], [], false]);
  };
  same("south", "page-xsmn-22-12-2026.html", "mien-nam-xsmn.rss", mn, "2026-12-22");
  same("south", "page-xsmn-20-12-2026.html", "mien-nam-xsmn.rss", mn, "2026-12-20");
  same("central", "page-xsmt-20-12-2026.html", "mien-trung-xsmt.rss", trung, "2026-12-20");
  same("north", "page-xsmb-20-12-2026.html", "mien-bac-xsmb.rss", bac, "2026-12-16");
});

test("Two websites: a disagreement is never used, a single one is flagged", () => {
  const t = ticket("Bến Tre 111395 22/12");
  const check = (minhNgoc: typeof south.draws, page: typeof south.draws) =>
    checkTraditional(t, mergeDraws({ minhNgoc, page, feed: {} }, "south"));
  const other = structuredClone(south.draws);
  other.bentre.levels["7"] = ["999"];
  assert.equal(check(other, south.draws).status, "pending");
  const flag = /Only one results site had these/;
  const both = buildReport([{ ticket: t, quantity: 1, outcome: check(south.draws, south.draws) }], en);
  assert.match(both, /YOU WON/);
  assert.doesNotMatch(both, flag);
  for (const one of [check(south.draws, {}), check({}, south.draws)]) {
    const report = buildReport([{ ticket: t, quantity: 1, outcome: one }], en);
    assert.match(report, /YOU WON/);
    assert.match(report, flag);
  }
  // Serial codes that differ are dropped, so the owner is told to check the code by hand.
  const north = parseMinhNgoc(read("minhngoc-mien-bac-22-12-2026.html"), "north", "2026-12-22");
  assert.ok(north.north.codes!.length > 0);
  const wrong = { north: { ...north.north, codes: ["99"] } };
  assert.deepEqual(mergeDraws({ minhNgoc: north, page: wrong, feed: {} }, "north").draws.north.codes, []);
});

test("Quantity: typed as x2, never mixed up with ticket numbers or dates", () => {
  const quantity = (line: string) => {
    const r = parseTicketLine(line, TODAY);
    return "error" in r ? r.error(en) : `${r.ticket.numbers} ×${r.quantity}`;
  };
  assert.equal(quantity("Bến Tre 776550 22/12"), "776550 ×1");
  assert.equal(quantity("Bến Tre 776550 22/12 x2"), "776550 ×2");
  assert.equal(quantity("Bến Tre 776550 ×3 22/12"), "776550 ×3");
  assert.equal(quantity("Bến Tre 776550 22/12 X 10"), "776550 ×10");
  assert.equal(quantity("Mega 8 13 16 33 36 43 20/12 x2"), "8 13 16 33 36 43 ×2");
  assert.equal(quantity("Miền Bắc 47422 mã 8 22/12 x2"), "47422 ×2");
  assert.match(quantity("Bến Tre 776550 22/12 x0"), /at least 1/);
  assert.match(quantity("Bến Tre 776550 22/12 x5000"), /more than one number/);
});

test("Quantity: the report multiplies the prize", () => {
  const t = ticket("Bến Tre 111161 22/12");
  const report = buildReport([{ ticket: t, quantity: 3, outcome: checkTraditional(t, south) }], en);
  assert.match(report, /YOU WON on 3 tickets\n\nBến Tre 111161, 22\/12\/2026 \(×3\)/);
  assert.match(report, /: 100,000 VND\nTotal for 3 tickets: 300,000 VND/);
});

test("The place decides the region, with or without XSMB, XSMT or XSMN", () => {
  const read = (line: string) => {
    const r = parseTicketLine(line, TODAY);
    return "error" in r ? r.error(en) : `${regionCode(r.ticket)} ${r.ticket.province}`.trim();
  };
  for (const line of ["XSMB 47422 22/12", "xs mb 47422 22/12", "Xổ số miền Bắc 47422 22/12", "Xổ số kiến thiết miền Bắc 47422 22/12",
    "XSMB Hà Nội 47422 22/12", "Quảng Ninh 47422 22/12", "Xổ số Bắc Ninh 47422 22/12", "Nam Định 47422 22/12", "XSMB 47422 mã 8 22/12 x2"]) {
    assert.equal(read(line), "XSMB", line);
  }
  for (const line of ["Đà Nẵng 123456 23/12", "XSMT Đà Nẵng 123456 23/12", "Đà Nẵng XSMT 123456 23/12",
    "Xổ số miền Trung Đà Nẵng 123456 23/12", "XSMN Đà Nẵng 123456 23/12"]) {
    assert.equal(read(line), "XSMT danang", line);
  }
  assert.equal(read("XSMN Bến Tre 776550 22/12"), "XSMN bentre");
  assert.equal(read("Quảng Nam 123456 22/12"), "XSMT quangnam");
  assert.equal(read("Mega 8 13 16 33 36 43 20/12"), "Vietlott");
  assert.match(read("XSMT 123456 23/12"), /XSMT has several draws a day, please add the province/);
  assert.match(read("XSMB Atlantis 47422 22/12"), /don't know that province/);
  assert.match(read("XSMB 123456 22/12"), /5 digits/);
});

test("Saved tickets are kept until one month after their draw, midnight in Vietnam", () => {
  const until = (drawDate: string) =>
    vietnamClock(new Date(keepUntil({ game: "south", province: "bentre", numbers: "776550", code: "", drawDate })));
  assert.deepEqual(until("2026-12-24"), { today: "2027-01-24", time: "00:00" });
  assert.deepEqual(until("2027-01-31"), { today: "2027-03-03", time: "00:00" }); // February is short: never less than a month
});
