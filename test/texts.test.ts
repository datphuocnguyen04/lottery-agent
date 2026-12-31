// Vietnamese and English must say the same things. The type check finds a missing text, these tests a forgotten translation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerOf } from "../lib/photos.ts";
import { languageOfApp, TEXTS } from "../lib/texts/index.ts";
import { NEWS } from "../lib/texts/news.ts";
import { exampleDates } from "../lib/tickets.ts";

const en = { ...TEXTS.en, news: NEWS.en };
const vi = { ...TEXTS.vi, news: NEWS.vi };

/** Stands for any value a text can take: a name, a number, a list or the dates of the examples. */
const ANY_VALUE = Object.assign(["7"], exampleDates("2026-12-21"));

/** Every text with its place, such as "report.won". A text with values gets the same one for each. */
function textsIn(value: unknown, place = ""): [string, string][] {
  if (typeof value === "string") return [[place, value]];
  if (typeof value === "function") return [[place, value(ANY_VALUE, ANY_VALUE, ANY_VALUE)]];
  return Object.entries(value as object).flatMap(([name, inner]) => textsIn(inner, place ? `${place}.${name}` : name));
}

test("Every text is there in both languages, and only the names of the jackpots are the same", () => {
  const [english, vietnamese] = [textsIn(en), new Map(textsIn(vi))];
  assert.ok(english.length > 100);
  assert.deepEqual(english.map(([place]) => place).sort(), [...vietnamese.keys()].sort());
  assert.deepEqual(
    english.filter(([place, text]) => vietnamese.get(place) === text).map(([place]) => place),
    ["prize.jackpot", "prize.jackpot1", "prize.jackpot2"],
  );
  for (const [place, text] of [...english, ...vietnamese]) assert.ok(text.trim() && !/undefined|\[object/.test(text), place);
});

test("Both languages show the same values, commands, times and examples", () => {
  const written = /^prize\.|otherLanguage\.command$/; // "1st prize" is "Giải nhất", and each language leads to the other one
  const values = (text: string) => (text.match(/\/[a-z_]+7?|\d[\d:/.,]*/g) ?? []).map((v) => v.replace(/[.,]/g, "")).sort();
  const vietnamese = new Map(textsIn(vi));
  for (const [place, text] of textsIn(en)) {
    if (!written.test(place)) assert.deepEqual(values(vietnamese.get(place)!), values(text), place);
  }
});

test("The words the bot asks for are the ones it understands", () => {
  for (const { yes, no, photo, guide } of [en, vi]) {
    assert.deepEqual([answerOf(yes), answerOf(no)], ["yes", "no"]);
    for (const text of [photo.confirm, photo.unanswered, guide.pages.photo.text]) {
      assert.deepEqual(text.match(/"[^"]+"/g), [`"${yes}"`, `"${no}"`]);
    }
  }
});

test("Vietnamese for a Vietnamese app, English for any other", () => {
  assert.deepEqual(["vi", "vi-VN", "VI", "en", "en-GB", "de", "vie", "", undefined].map(languageOfApp),
    ["vi", "vi", "vi", "en", "en", "en", "en", "en", "en"]);
});
