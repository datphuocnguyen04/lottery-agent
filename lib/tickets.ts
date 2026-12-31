// Reads ticket messages. Pure: no network, no clock.
// Dates are always ISO strings (YYYY-MM-DD) in Vietnam time.
import type { Say } from "./texts/index.ts";

export type Region = "north" | "central" | "south";
export type VietlottGame = "mega" | "power";
export type Game = Region | VietlottGame;

export type Ticket = {
  game: Game;
  /** Canonical province key for central/south, otherwise "". */
  province: string;
  /** 5 digits (north), 6 digits (central/south) or "5 12 23 30 38 44" (Vietlott). */
  numbers: string;
  /** Serial code printed on a North ticket, "" if not given. */
  code: string;
  drawDate: string;
};

/** Identical tickets, counted. */
export type Lot = { ticket: Ticket; quantity: number };

const PROVINCES: Record<string, { name: string; region: "central" | "south"; aliases?: string[] }> = {
  angiang: { name: "An Giang", region: "south" },
  baclieu: { name: "Bạc Liêu", region: "south" },
  bentre: { name: "Bến Tre", region: "south" },
  binhduong: { name: "Bình Dương", region: "south" },
  binhphuoc: { name: "Bình Phước", region: "south" },
  binhthuan: { name: "Bình Thuận", region: "south" },
  camau: { name: "Cà Mau", region: "south" },
  cantho: { name: "Cần Thơ", region: "south" },
  dongnai: { name: "Đồng Nai", region: "south" },
  dongthap: { name: "Đồng Tháp", region: "south" },
  haugiang: { name: "Hậu Giang", region: "south" },
  hochiminh: { name: "Hồ Chí Minh", region: "south", aliases: ["hcm", "saigon", "sg"] },
  kiengiang: { name: "Kiên Giang", region: "south" },
  lamdong: { name: "Lâm Đồng (Đà Lạt)", region: "south", aliases: ["dalat", "dalatlamdong", "lamdongdalat"] },
  longan: { name: "Long An", region: "south" },
  soctrang: { name: "Sóc Trăng", region: "south" },
  tayninh: { name: "Tây Ninh", region: "south" },
  tiengiang: { name: "Tiền Giang", region: "south" },
  travinh: { name: "Trà Vinh", region: "south" },
  vinhlong: { name: "Vĩnh Long", region: "south" },
  vungtau: { name: "Vũng Tàu", region: "south", aliases: ["bariavungtau", "brvt"] },
  binhdinh: { name: "Bình Định", region: "central" },
  danang: { name: "Đà Nẵng", region: "central" },
  daklak: { name: "Đắk Lắk", region: "central", aliases: ["dacklac", "daclac", "daclak", "daklac"] },
  daknong: { name: "Đắk Nông", region: "central", aliases: ["dacnong"] },
  gialai: { name: "Gia Lai", region: "central" },
  khanhhoa: { name: "Khánh Hòa", region: "central" },
  kontum: { name: "Kon Tum", region: "central" },
  ninhthuan: { name: "Ninh Thuận", region: "central" },
  phuyen: { name: "Phú Yên", region: "central" },
  quangbinh: { name: "Quảng Bình", region: "central" },
  quangnam: { name: "Quảng Nam", region: "central" },
  quangngai: { name: "Quảng Ngãi", region: "central" },
  quangtri: { name: "Quảng Trị", region: "central" },
  thuathienhue: { name: "Thừa Thiên Huế", region: "central", aliases: ["hue", "tthue"] },
};

const NORTH_DIGITS = 5;
const PROVINCE_DIGITS = 6;

/** drawDays count from Sunday = 0. */
const VIETLOTT_RULES: Record<VietlottGame, { name: string; picks: number; max: number; drawDays: number[] }> = {
  mega: { name: "Mega 6/45", picks: 6, max: 45, drawDays: [3, 5, 0] },
  power: { name: "Power 6/55", picks: 6, max: 55, drawDays: [2, 4, 6] },
};
export const isVietlott = (game: Game): game is VietlottGame => game === "mega" || game === "power";

const ONE_DAY_MS = 86_400_000;
const VIETNAM_OFFSET_MS = 7 * 3_600_000; // UTC+7 all year
const KEEP_DAYS = 31; // never less than a calendar month

/** The places that take turns to hold the one Northern draw of the day. */
const NORTH_PLACES = ["north", "thudo", "hanoi", "quangninh", "bacninh", "haiphong", "namdinh", "thaibinh"];

/** "Miền Trung", "XSMT", "xs mt" or "MT", in text without Vietnamese marks. */
const REGION_NAME = /\b(?:xs\W*)?(?:mien\W*(bac|trung|nam)|m([btn]))\b/g;
const REGION_OF_NAME: Record<string, Region> = { bac: "north", b: "north", trung: "central", t: "central", nam: "south", n: "south" };
const REGION_CODE: Record<Region, string> = { north: "XSMB", central: "XSMT", south: "XSMN" };

/** Lower case, no Vietnamese marks. */
export function plain(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase();
}

/** Tickets may print more than the place: "Xổ số kiến thiết tỉnh ...", "Thành phố ...", "TP. ...". */
const placeKey = (name: string) =>
  plain(name).replace(/[^a-z]/g, "").replace(/^(xo(so)?(kienthiet)?|xskt)?(tinh|thanhpho|tp)?/, "");

export function provinceKey(name: string): string | null {
  const key = placeKey(name);
  if (PROVINCES[key]) return key;
  for (const [canonical, info] of Object.entries(PROVINCES)) {
    if (info.aliases?.includes(key)) return canonical;
  }
  return null;
}

export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(iso + "T00:00:00Z") + days * ONE_DAY_MS).toISOString().slice(0, 10);
}

/** The date and the time ("19:30") in Vietnam. */
export function vietnamClock(now: Date): { today: string; time: string } {
  const local = new Date(now.getTime() + VIETNAM_OFFSET_MS).toISOString();
  return { today: local.slice(0, 10), time: local.slice(11, 16) };
}

export function shortDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

export function makeDate(day: number, month: number, year: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

const TUESDAY = 2; // counted from Sunday = 0

/** Dates like "22/12" for the examples people may copy. */
export type ExampleDates = { tuesday: string; wednesday: string };

/** The next draws of every game in the examples: Bến Tre and Power on Tuesday, Đà Nẵng and Mega on Wednesday. */
export function exampleDates(today: string): ExampleDates {
  const daysToTuesday = (TUESDAY - new Date(today + "T00:00:00Z").getUTCDay() + 7) % 7;
  const tuesday = addDays(today, daysToTuesday);
  const dayAndMonth = (iso: string) => shortDate(iso).slice(0, 5);
  return { tuesday: dayAndMonth(tuesday), wednesday: dayAndMonth(addDays(tuesday, 1)) };
}

/** Without a year, pick the year that puts the date nearest to today. */
function resolveDate({ day, month, year }: { day: number; month: number; year: number | null }, today: string): string | null {
  if (year !== null) return makeDate(day, month, year < 100 ? 2000 + year : year);
  const thisYear = Number(today.slice(0, 4));
  const distance = (iso: string) => Math.abs(Date.parse(iso) - Date.parse(today));
  const options = [thisYear - 1, thisYear, thisYear + 1]
    .map((y) => makeDate(day, month, y))
    .filter((d): d is string => d !== null);
  options.sort((a, b) => distance(a) - distance(b));
  return options[0] ?? null;
}

// ---------------------------------------------------------------- tickets

/** The same for identical tickets only, so each ticket is saved once, with a quantity. */
export const ticketId = (t: Ticket) => [t.game, t.province, t.numbers, t.code, t.drawDate].join("|");

/** When a saved ticket is old enough to delete: one month after its draw, in milliseconds like Date.now(). */
export const keepUntil = ({ drawDate }: Ticket) => Date.parse(addDays(drawDate, KEEP_DAYS)) - VIETNAM_OFFSET_MS;

export function combine(lots: Lot[]): Lot[] {
  const byId = new Map<string, Lot>();
  for (const { ticket, quantity } of lots) {
    const id = ticketId(ticket);
    byId.set(id, { ticket, quantity: quantity + (byId.get(id)?.quantity ?? 0) });
  }
  return [...byId.values()];
}

/** error says what is wrong, in the language of whoever will read it. */
type Parsed = Lot | { error: Say };

const VIETLOTT_NAME = /\b(mega|power)\b\s*(?:6\s*\/\s*[45]5\b|6[45]5\b)?/;
const QUANTITY = /\s[x×]\s*(\d{1,3})(?=\s)/;
const DATES = /(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d/])/g;
const SERIAL_CODE = /\b(?:ma|ky hieu|kh)\s*:?\s*(\d{1,2})\s*[a-z]{0,2}(?=\s)/;
const FILLERS = /\b(?:ve|so|dai|tinh|xs|ngay)\b/g;
/** A comma starts the next ticket, except before "x2" or "mã 8" and between the small numbers of Mega and Power. */
const NEXT_TICKET = /,(?!\s*(?:(?:x|×|mã|ma|ký hiệu|ky hieu|kh)\s*:?\s*\d|\d{1,2}(?![\d/])))/i;

/** Text as the patterns expect it. Inside one ticket, a comma means no more than a space. */
const spaced = (text: string) => ` ${plain(text).replace(/,/g, " ").trim()} `;

/** One part of a line, not checked yet. place can also be a game, such as "mega". */
type Part = { text: string; place: string; date: string; hasNumber: boolean };

function takeApart(text: string): Part {
  const line = spaced(text).replace(VIETLOTT_NAME, " $1 ");
  const rest = line.replace(DATES, " ");
  const words = rest.replace(QUANTITY, " ").replace(SERIAL_CODE, " ").replace(FILLERS, " ");
  return { text, place: words.replace(/[^a-z]+/g, " ").trim(), date: line.match(DATES)?.[0] ?? "", hasNumber: /\d/.test(rest) };
}

/**
 * The tickets in one typed line: one, or several with commas between them. If the line names only one place, it counts
 * for all of them, and so does a single date at the end. Anything less clear is an error: a wrong guess would mean a wrong result.
 */
export function parseTypedLine(line: string, today: string): { text: string; parsed: Parsed }[] {
  const whole = { text: line, parsed: parseTicketLine(line, today) };
  const parts = line.normalize("NFC").split(NEXT_TICKET).map((text) => text.trim()).filter(Boolean).map(takeApart);
  if ("ticket" in whole.parsed || parts.filter((part) => part.hasNumber).length < 2) return [whole];

  const places = parts.map((part) => part.place).filter(Boolean);
  const dates = parts.map((part) => part.date).filter(Boolean);
  const dateAtEnd = parts[parts.length - 1].date;
  const linePlace = places.every((place) => place === places[0]) ? (places[0] ?? "") : "";
  const lineDate = dates.every((date) => date === dateAtEnd) ? dateAtEnd : null; // null: unclear for tickets without one

  const parse = ({ text, place, date }: Part): Parsed => {
    if (!date && lineDate === null) return { error: (t) => t.problem.noDate };
    return parseTicketLine(`${place ? "" : linePlace} ${text} ${date ? "" : lineDate}`, today);
  };
  // In "Bến Tre, 776550, 776551, 22/12" the first and the last part are no tickets, they only name what all share.
  const isShared = (part: Part) => !part.hasNumber && ["", linePlace].includes(part.place) && ["", lineDate].includes(part.date);
  return parts.filter((part) => !isShared(part)).map((part) => ({ text: part.text, parsed: parse(part) }));
}

/** Reads exactly one ticket. Photos come through here too. */
export function parseTicketLine(line: string, today: string): Parsed {
  let rest = spaced(line);

  // Remove the game's own "6/45" before looking for dates.
  let vietlott: VietlottGame | null = null;
  rest = rest.replace(VIETLOTT_NAME, (_all, game) => {
    vietlott = game;
    return " ";
  });

  let quantity = 1;
  rest = rest.replace(QUANTITY, (_all, count) => {
    quantity = Number(count);
    return " ";
  });
  if (quantity === 0) return { error: (t) => t.problem.noQuantity };

  const dated = takeDate(rest, today);
  if ("error" in dated) return dated;
  const parsed = vietlott ? parseVietlottTicket(vietlott, dated) : parseTraditionalTicket(dated);
  return "error" in parsed ? parsed : { ...parsed, quantity };
}

/** The draw date, and the text that is left without it. No date means today. */
type Dated = { drawDate: string; rest: string };
type ParsedTicket = { ticket: Ticket } | { error: Say };

function takeDate(line: string, today: string): Dated | { error: Say } {
  const dates = [...line.matchAll(DATES)];
  if (dates.length > 1) return { error: (t) => t.problem.severalDates };
  let drawDate = today;
  let rest = line;
  if (dates.length === 1) {
    const [text, d, m, y] = dates[0];
    const found = resolveDate({ day: Number(d), month: Number(m), year: y ? Number(y) : null }, today);
    if (!found) return { error: (t) => t.problem.notADate(text) };
    drawDate = found;
    rest = line.replace(text, " ");
  }
  if (rest.includes("/")) return { error: (t) => t.problem.unreadableDate };
  return { drawDate, rest };
}

function parseVietlottTicket(game: VietlottGame, { drawDate, rest }: Dated): ParsedTicket {
  if (/[a-z]/.test(rest)) return { error: (t) => t.problem.unreadable };
  const { name, picks: count, max, drawDays } = VIETLOTT_RULES[game];
  const picks = (rest.match(/\d+/g) ?? []).map(Number);
  if (picks.length !== count) return { error: (t) => t.problem.wrongCount(name, count, picks.length) };
  if (new Set(picks).size !== count) return { error: (t) => t.problem.repeatedNumber };
  if (picks.some((n) => n < 1 || n > max)) return { error: (t) => t.problem.outOfRange(name, max) };
  if (!drawDays.includes(new Date(drawDate + "T00:00:00Z").getUTCDay())) {
    return { error: (t) => t.problem.notADrawDay(shortDate(drawDate), name, t.problem.drawDays[game]) };
  }
  picks.sort((a, b) => a - b);
  return { ticket: { game, province: "", numbers: picks.join(" "), code: "", drawDate } };
}

function parseTraditionalTicket({ drawDate, rest }: Dated): ParsedTicket {
  let code = "";
  const withoutCode = rest.replace(SERIAL_CODE, (_all, c) => {
    code = String(Number(c));
    return " ";
  });

  const digits = withoutCode.match(/\d+/g) ?? [];
  const name = withoutCode.replace(/[\d]+/g, " ").replace(FILLERS, " ");
  if (digits.length !== 1) {
    return { error: (t) => (digits.length === 0 ? t.problem.noNumber : t.problem.severalNumbers) };
  }

  const place = findPlace(name);
  if ("error" in place) return place;
  if (place.region === "north") {
    if (digits[0].length !== NORTH_DIGITS) {
      return { error: (t) => t.problem.wrongLength(t.problem.north, NORTH_DIGITS, digits[0]) };
    }
    return { ticket: { game: "north", province: "", numbers: digits[0], code, drawDate } };
  }
  const { region, province } = place;
  if (code) return { error: (t) => t.problem.codeNotNorth };
  if (digits[0].length !== PROVINCE_DIGITS) {
    return { error: (t) => t.problem.wrongLength(PROVINCES[province].name, PROVINCE_DIGITS, digits[0]) };
  }
  return { ticket: { game: region, province, numbers: digits[0], code: "", drawDate } };
}

/** The place decides the region. A region name only counts without a place, and is enough only for the North. */
function findPlace(name: string): { region: Region; province: string } | { error: Say } {
  const [regionName] = name.matchAll(REGION_NAME);
  const region = regionName && REGION_OF_NAME[regionName[1] ?? regionName[2]];
  const placeName = name.replace(REGION_NAME, " ");
  const key = placeKey(placeName);

  const province = provinceKey(placeName);
  if (province) return { region: PROVINCES[province].region, province };
  if (NORTH_PLACES.includes(key) || (!key && region === "north")) return { region: "north", province: "" };
  if (key) return { error: (t) => t.problem.unknownPlace };
  if (region) return { error: (t) => t.problem.severalDraws(REGION_CODE[region]) };
  return { error: (t) => t.problem.noPlace };
}

/** "XSMB", "XSMT", "XSMN", or "Vietlott", which is drawn for the whole country. */
export const regionCode = ({ game }: Ticket) => (isVietlott(game) ? "Vietlott" : REGION_CODE[game]);

/** All tickets of one draw have this in common, such as "XSMN 22/12/2026". */
export const describeDraw = ({ game, drawDate }: Ticket) =>
  `${isVietlott(game) ? VIETLOTT_RULES[game].name : REGION_CODE[game]} ${shortDate(drawDate)}`;

export function describeTicket(t: Ticket): string {
  const place = isVietlott(t.game) ? VIETLOTT_RULES[t.game].name : t.game === "north" ? "Miền Bắc" : PROVINCES[t.province].name;
  return `${place} ${t.numbers}${t.code ? ` mã ${t.code}` : ""}, ${shortDate(t.drawDate)}`;
}

export const describeLot = ({ ticket, quantity }: Lot) => describeTicket(ticket) + (quantity > 1 ? ` (×${quantity})` : "");
