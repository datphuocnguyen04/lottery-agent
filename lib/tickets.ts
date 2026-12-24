// Reads ticket messages. Pure: no network, no clock.
// Dates are always ISO strings (YYYY-MM-DD) in Vietnam time.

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
const VIETLOTT_RULES: Record<VietlottGame, { picks: number; max: number; drawDays: number[]; dayNames: string }> = {
  mega: { picks: 6, max: 45, drawDays: [3, 5, 0], dayNames: "Wed, Fri, Sun" },
  power: { picks: 6, max: 55, drawDays: [2, 4, 6], dayNames: "Tue, Thu, Sat" },
};

const ONE_DAY_MS = 86_400_000;
const VIETNAM_OFFSET_MS = 7 * 3_600_000; // UTC+7 all year

const NORTH_NAMES = ["mienbac", "mb", "xsmb", "north", "hanoi", "thudo"];

/** Lower case, no Vietnamese marks. */
export function plain(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase();
}

export function provinceKey(name: string): string | null {
  // Tickets may print more than the name: "Xổ số kiến thiết tỉnh ...", "Thành phố ...", "TP. ...".
  const key = plain(name).replace(/[^a-z]/g, "").replace(/^(xo(so)?kienthiet|xskt)?(tinh|thanhpho|tp)?/, "");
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

export const HELP = [
  "Send one ticket per line, with the draw date:",
  "Bến Tre 776550 22/12",
  "Miền Bắc 47422 mã 8 22/12",
  "Mega 8 13 16 33 36 43 20/12",
  "Power 5 18 19 21 44 45 22/12",
  "No date means today. For several identical tickets, add x2, x3...",
].join("\n");

/** The same for identical tickets only, so each ticket is saved once, with a quantity. */
export const ticketId = (t: Ticket) => [t.game, t.province, t.numbers, t.code, t.drawDate].join("|");

export function combine(lots: Lot[]): Lot[] {
  const byId = new Map<string, Lot>();
  for (const { ticket, quantity } of lots) {
    const id = ticketId(ticket);
    byId.set(id, { ticket, quantity: quantity + (byId.get(id)?.quantity ?? 0) });
  }
  return [...byId.values()];
}

type Parsed = Lot | { error: string };

export function parseTicketLine(line: string, today: string): Parsed {
  let rest = " " + plain(line).trim() + " ";

  // Remove the game's own "6/45" before looking for dates.
  let vietlott: VietlottGame | null = null;
  rest = rest.replace(/\b(mega|power)\b\s*(?:6\s*\/\s*[45]5\b|6[45]5\b)?/, (_all, game) => {
    vietlott = game;
    return " ";
  });

  let quantity = 1;
  rest = rest.replace(/\s[x×]\s*(\d{1,3})(?=\s)/, (_all, count) => {
    quantity = Number(count);
    return " ";
  });
  if (quantity === 0) return { error: "the quantity must be at least 1" };

  const dated = takeDate(rest, today);
  if ("error" in dated) return dated;
  const parsed = vietlott ? parseVietlottTicket(vietlott, dated) : parseTraditionalTicket(dated);
  return "error" in parsed ? parsed : { ...parsed, quantity };
}

/** The draw date, and the text that is left without it. No date means today. */
type Dated = { drawDate: string; rest: string };
type ParsedTicket = { ticket: Ticket } | { error: string };

function takeDate(line: string, today: string): Dated | { error: string } {
  const dates = [...line.matchAll(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d/])/g)];
  if (dates.length > 1) return { error: "I found more than one date" };
  let drawDate = today;
  let rest = line;
  if (dates.length === 1) {
    const [text, d, m, y] = dates[0];
    const found = resolveDate({ day: Number(d), month: Number(m), year: y ? Number(y) : null }, today);
    if (!found) return { error: `${text} is not a real date` };
    drawDate = found;
    rest = line.replace(text, " ");
  }
  if (rest.includes("/")) return { error: "I could not read the date, please write it like 22/12" };
  return { drawDate, rest };
}

function parseVietlottTicket(game: VietlottGame, { drawDate, rest }: Dated): ParsedTicket {
  if (/[a-z]/.test(rest)) return { error: "I could not read this ticket" };
  const { picks: count, max, drawDays, dayNames } = VIETLOTT_RULES[game];
  const picks = (rest.match(/\d+/g) ?? []).map(Number);
  if (picks.length !== count) return { error: `a ${game} ticket needs ${count} numbers, I found ${picks.length}` };
  if (new Set(picks).size !== count) return { error: "a number is repeated" };
  if (picks.some((n) => n < 1 || n > max)) return { error: `${game} numbers go from 1 to ${max}` };
  if (!drawDays.includes(new Date(drawDate + "T00:00:00Z").getUTCDay())) {
    return { error: `${shortDate(drawDate)} is not a ${game} draw day (${dayNames})` };
  }
  picks.sort((a, b) => a - b);
  return { ticket: { game, province: "", numbers: picks.join(" "), code: "", drawDate } };
}

function parseTraditionalTicket({ drawDate, rest }: Dated): ParsedTicket {
  let code = "";
  const withoutCode = rest.replace(/\b(?:ma|ky hieu|kh)\s*:?\s*(\d{1,2})\s*[a-z]{0,2}(?=\s)/, (_all, c) => {
    code = String(Number(c));
    return " ";
  });

  const digits = withoutCode.match(/\d+/g) ?? [];
  const name = withoutCode.replace(/[\d]+/g, " ").replace(/\b(?:ve|so|dai|tinh|xs|ngay)\b/g, " ");
  const nameKey = name.replace(/[^a-z]/g, "");
  if (digits.length !== 1) {
    return { error: digits.length === 0 ? "I found no ticket number" : "I found more than one number" };
  }

  if (NORTH_NAMES.includes(nameKey)) {
    if (digits[0].length !== NORTH_DIGITS) {
      return { error: `a North ticket has ${NORTH_DIGITS} digits, ${digits[0]} has ${digits[0].length}` };
    }
    return { ticket: { game: "north", province: "", numbers: digits[0], code, drawDate } };
  }
  const province = provinceKey(name);
  if (!province) return { error: nameKey ? "I don't know that province" : "please add the province" };
  if (code) return { error: "only North tickets use a serial code here" };
  if (digits[0].length !== PROVINCE_DIGITS) {
    return { error: `a ${PROVINCES[province].name} ticket has ${PROVINCE_DIGITS} digits, ${digits[0]} has ${digits[0].length}` };
  }
  return { ticket: { game: PROVINCES[province].region, province, numbers: digits[0], code: "", drawDate } };
}

export function describeTicket(t: Ticket): string {
  const place =
    t.game === "north" ? "Miền Bắc" : t.game === "mega" ? "Mega 6/45" : t.game === "power" ? "Power 6/55" : PROVINCES[t.province].name;
  return `${place} ${t.numbers}${t.code ? ` mã ${t.code}` : ""}, ${shortDate(t.drawDate)}`;
}

export const describeLot = ({ ticket, quantity }: Lot) => describeTicket(ticket) + (quantity > 1 ? ` (×${quantity})` : "");
