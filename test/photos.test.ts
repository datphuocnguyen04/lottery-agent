// Run: node --test test/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerOf, confirmMessage, readPhotoItems, reminder, sortPhotoTickets } from "../lib/photos.ts";
import type { Outcome } from "../lib/results.ts";
import { TEXTS } from "../lib/texts/index.ts";
import type { Ticket } from "../lib/tickets.ts";

const TODAY = "2026-12-23";
const { en } = TEXTS;
const one = (item: object) => readPhotoItems([item], TODAY);

test("Good photos become tickets", () => {
  assert.deepEqual(one({ game: "north", numbers: "04742", code: "8NA", draw_date: "22/12/2026" }).tickets, [
    { game: "north", province: "", numbers: "04742", code: "8", drawDate: "2026-12-22" },
  ]);
  assert.equal(one({ game: "province", province: "Bến Tre", numbers: "009 825", draw_date: "22/12/2026" }).tickets[0].numbers, "009825");
  assert.equal(one({ game: "mega", numbers: "05 12 23 30 38 44", draw_date: "30/12/2026" }).tickets[0].numbers, "5 12 23 30 38 44");
});

test("Anything unclear is refused, never guessed", () => {
  for (const item of [
    { game: "province", province: "Bến Tre", numbers: "77?550", draw_date: "22/12/2026" },
    { game: "province", province: "Bến Tre", numbers: "776550", draw_date: "" }, // must not become today
    { game: "province", province: "Bến Tre", numbers: "776550", draw_date: "22/12" },
    { game: "province", province: "", numbers: "776550", draw_date: "22/12/2026" },
    { game: "province", province: "Bến Tre", numbers: "77655", draw_date: "22/12/2026" },
    { game: "north", numbers: "009825", code: "1", draw_date: "03/09/2012" },
    { game: "mega", numbers: "5 12 23 30 38 44", draw_date: "29/12/2026" }, // not a draw day
    { game: "other", numbers: "123456", draw_date: "22/12/2026" },
    {},
  ]) {
    const r = one(item);
    assert.equal(r.tickets.length, 0, JSON.stringify(item));
    assert.equal(r.problems.length, 1);
  }
});

test("Only a clear yes or no counts as an answer", () => {
  for (const w of ["yes", "Yes!", " OK ", "có", "Đúng"]) assert.equal(answerOf(w), "yes", w);
  for (const w of ["no", "Không", "ko", "sai."]) assert.equal(answerOf(w), "no", w);
  for (const w of ["yes but the last digit is 5", "Bến Tre 776550", "", "not ok"]) assert.equal(answerOf(w), null, w);
});

test("The confirmation shows every digit", () => {
  const { tickets } = one({ game: "province", province: "Bến Tre", numbers: "000111", draw_date: "22/12/2026" });
  assert.match(confirmMessage([{ ticket: tickets[0], quantity: 1, saved: 0, result: "" }], en), /• Bến Tre 000111, 22\/12\/2026/);
});

const bt = (numbers: string): Ticket => ({ game: "south", province: "bentre", numbers, code: "", drawDate: "2026-12-22" });
const won: Outcome = { status: "won", prizes: [{ name: "8", amount: 100_000 }], total: 100_000 };
const pending: Outcome = { status: "pending", reason: "unreachable" };

test("One photo, many tickets: only wins and open tickets are held", () => {
  const { held, report } = sortPhotoTickets([
    { ticket: bt("111161"), quantity: 1, outcome: won },
    { ticket: bt("222222"), quantity: 1, outcome: { status: "lost" } },
    { ticket: bt("333333"), quantity: 1, outcome: { status: "no-draw" } },
    { ticket: bt("444444"), quantity: 1, outcome: null },
    { ticket: bt("555555"), quantity: 1, outcome: pending },
  ], en);
  assert.deepEqual(held.map((h) => h.ticket.numbers), ["111161", "444444", "555555"]);
  assert.match(held[0].result, /YOU WON\n\nBến Tre 111161/);
  assert.doesNotMatch(held[0].result, /222222/); // each row stores its own result only
  assert.deepEqual(held.slice(1).map((h) => h.result), ["", ""]);
  // Every settled number is shown, because losing tickets are never confirmed.
  for (const n of ["111161", "222222", "333333"]) assert.match(report, new RegExp(n));
  assert.doesNotMatch(report, /444444|555555/);
  assert.match(report, /please type that ticket/);
});

test("Nothing to save: nothing is held. Sites down: held, never called lost", () => {
  assert.deepEqual(sortPhotoTickets([{ ticket: bt("222222"), quantity: 1, outcome: { status: "lost" } }], en).held, []);
  const down = sortPhotoTickets([{ ticket: bt("222222"), quantity: 1, outcome: pending }], en);
  assert.equal(down.held.length, 1);
  assert.equal(down.report, "");
});

test("A win that was not confirmed is never described as unchecked", () => {
  const held = [{ ticket: bt("111161"), quantity: 1, saved: 0, result: "won" }, { ticket: bt("444444"), quantity: 1, saved: 0, result: "" }];
  assert.match(reminder(held, en), /Won:\n• Bến Tre 111161[^\n]*\n\n⏳ Not checked:\n• Bến Tre 444444/);
  assert.match(confirmMessage(held, en), /Won:\n• Bến Tre 111161[^\n]*\n\n⏳ No result yet:\n• Bến Tre 444444/);
  assert.doesNotMatch(reminder(held.slice(0, 1), en), /Not checked/);
});

test("Dates are read however the ticket prints them", () => {
  for (const draw_date of ["21/12/2026", "21-12-2026", "21.12.2026", "21 - 12 - 2026"]) {
    const { tickets } = readPhotoItems([{ game: "province", province: "Hồ Chí Minh", numbers: "328812", code: "", draw_date }], "2026-12-24");
    assert.equal(tickets[0]?.drawDate, "2026-12-21", draw_date);
  }
});

test("A Vietlott ticket prints its year with two digits", () => {
  const { tickets, problems } = readPhotoItems([{ game: "power", province: "", numbers: "04 07 11 25 46 49", code: "", draw_date: "31/12/26" }], "2026-12-31");
  assert.deepEqual([tickets[0]?.drawDate, problems], ["2026-12-31", []]);
});

test("Provinces are known by the longer names that tickets print", () => {
  const names = {
    "Bà Rịa Vũng Tàu": "vungtau", "BÀ RỊA - VŨNG TÀU": "vungtau", "Xổ số kiến thiết Vũng Tàu": "vungtau",
    "Thành phố Hồ Chí Minh": "hochiminh", "TP. HCM": "hochiminh", "TP.HỒ CHÍ MINH": "hochiminh",
    "Đà Lạt - Lâm Đồng": "lamdong", "Tỉnh Bến Tre": "bentre", "Thành phố Huế": "thuathienhue",
  };
  for (const [province, key] of Object.entries(names)) {
    const item = { game: "province", province, numbers: "504129", code: "", draw_date: "22/12/2026" };
    const { tickets, problems } = readPhotoItems([item], "2026-12-24");
    assert.deepEqual([province, tickets[0]?.province, problems], [province, key, []]);
  }
});

test("The confirmation shows the quantity and the new total", () => {
  const held = [{ ticket: bt("444444"), quantity: 2, saved: 0, result: "" }, { ticket: bt("555555"), quantity: 1, saved: 2, result: "" }];
  const message = confirmMessage(held, en);
  assert.match(message, /444444, 22\/12\/2026 \(×2\)/);
  assert.match(message, /555555, 22\/12\/2026 \(×1 more, ×3 in total\)/);
});
