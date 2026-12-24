// Reads results and decides prizes. Pure: no network, no clock.
import { linksFor } from "./sources.ts";
import { describeLot, makeDate, plain, provinceKey, type Lot, type Region, type Ticket } from "./tickets.ts";

export type Prize = { name: string; amount: number | null; note?: string };

/** Prize level ("DB", "1".."8") to the drawn numbers. */
export type Draw = { levels: Record<string, string[]>; codes?: string[] };

export type Outcome =
  | { status: "won"; prizes: Prize[]; total: number; oneSite?: boolean }
  | { status: "lost"; oneSite?: boolean }
  | { status: "no-draw" }
  | { status: "pending"; reason: string };

/** level: [how many numbers, digits in each] */
const SOUTH_SHAPE: Record<string, [number, number]> = {
  DB: [1, 6], "1": [1, 5], "2": [1, 5], "3": [2, 5], "4": [7, 5], "5": [1, 4], "6": [3, 4], "7": [1, 3], "8": [1, 2],
};
const NORTH_SHAPE: Record<string, [number, number]> = {
  DB: [1, 5], "1": [1, 5], "2": [2, 5], "3": [6, 5], "4": [4, 4], "5": [6, 4], "6": [3, 3], "7": [4, 2],
};

/** Every prize present with the right count and length. Rejects half-finished draws. */
export function isComplete(draw: Draw, region: Region): boolean {
  const shape = region === "north" ? NORTH_SHAPE : SOUTH_SHAPE;
  return Object.entries(shape).every(([level, [count, length]]) => {
    const numbers = draw.levels[level] ?? [];
    return numbers.length === count && numbers.every((n) => n.length === length && /^\d+$/.test(n));
  });
}

/**
 * Province key ("north" for the North) to draw, for one date. May hold unfinished draws, and
 * provinces with an unknown spelling under "?name"; mergeDraws deals with both.
 */
export type DrawSet = Record<string, Draw>;

const linkDate = (d: string, m: string, y: string) => makeDate(Number(d), Number(m), Number(y));

/**
 * RSS feed. The date comes only from the item link: titles have no year and pubDate is wrong,
 * and the feed can contain items that are more than a year old.
 */
export function parseRss(xml: string, region: Region, date: string): DrawSet {
  const out: DrawSet = {};
  for (const [, item] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const link = item.match(/<link>[^<]*ngay-(\d{1,2})-(\d{1,2})-(\d{4})<\/link>/);
    if (!link || linkDate(link[1], link[2], link[3]) !== date) continue;
    const body = item.match(/<description>([\s\S]*?)<\/description>/)?.[1] ?? "";
    let key: string | null = region === "north" ? "north" : null;
    for (const raw of body.split("\n")) {
      const line = raw.trim();
      const header = line.match(/^\[(.+)\]$/);
      if (header) {
        key = provinceKey(header[1]) ?? "?" + plain(header[1]);
        out[key] ??= { levels: {} };
        continue;
      }
      if (!key) continue;
      const draw = (out[key] ??= { levels: {} });
      // The feed drops a line break: "7: 4388: 21" means 7th prize 438 and 8th prize 21.
      const glued = region !== "north" && line.match(/^7:\s*(\d{3})\s*8:\s*(\d{2})$/);
      if (glued) {
        draw.levels["7"] = [glued[1]];
        draw.levels["8"] = [glued[2]];
        continue;
      }
      const row = line.match(/^(ĐB|[1-8]):\s*(.+)$/);
      if (row) draw.levels[row[1] === "ĐB" ? "DB" : row[1]] = row[2].split("-").map((n) => n.trim());
    }
  }
  return out;
}

const cells = (row: string) => [...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((m) => m[1]);
const numbersIn = (html: string) => html.replace(/<[^>]+>/g, " ").match(/\d+/g) ?? [];

/**
 * Dated result page. The page title cannot be trusted (the North page for 20/12/2026 showed the
 * draw of 16/12/2026), so each table is matched on its own data-url date stamp.
 */
export function parsePage(html: string, region: Region, date: string): DrawSet {
  const out: DrawSet = {};
  for (const [table] of html.matchAll(/<table[^>]*id="(?:MB|MN|MT)\d+"[^>]*>[\s\S]*?<\/table>/g)) {
    const stamps = [...table.matchAll(/data-url="([a-z-]+)\/(\d{1,2})-(\d{1,2})-(\d{4})"/g)];
    if (stamps.length === 0 || stamps.some((s) => linkDate(s[2], s[3], s[4]) !== date)) continue;
    const rows = table.split(/<tr[^>]*>/).slice(1);

    if (region === "north") {
      if (stamps[0][1] !== "thu-do") continue;
      const draw: Draw = { levels: {} };
      for (const row of rows) {
        const [label, value] = cells(row);
        const level = label?.match(/^(?:ĐB|G\.?([1-7]))$/);
        if (level) draw.levels[level[1] ?? "DB"] = numbersIn(value);
      }
      const codes = table.match(/Mã ĐB:\s*<strong[^>]*>([^<]*)/);
      if (codes) draw.codes = codes[1].match(/\d+/g) ?? [];
      out.north = draw;
      continue;
    }

    const keys = stamps.map((s) => provinceKey(s[1]) ?? "?" + s[1]);
    for (const key of keys) out[key] ??= { levels: {} };
    for (const row of rows) {
      const [label, ...values] = cells(row);
      const level = label?.match(/^(?:ĐB|G\.?([1-8]))$/);
      if (!level || values.length !== keys.length) continue;
      keys.forEach((key, i) => {
        out[key].levels[level[1] ?? "DB"] = numbersIn(values[i]);
      });
    }
  }
  return out;
}

/** Minh Ngọc result page: one box per day for the last 7 days, each with its own date. */
export function parseMinhNgoc(html: string, region: Region, date: string): DrawSet {
  const out: DrawSet = {};
  for (const box of html.split('class="box_kqxs"').slice(1)) {
    const day = box.match(/class="ngay">[\s\S]*?(\d{1,2})\/(\d{1,2})\/(\d{4})<\/a>/);
    if (!day || linkDate(day[1], day[2], day[3]) !== date) continue;
    for (const table of box.split(region === "north" ? 'class="bkqtinhmienbac"' : 'class="rightcl"').slice(1)) {
      const slug = table.match(/class="tinh">\s*<a href="[^"]*\/([a-z-]+)\.html"/)?.[1];
      if (region !== "north" && !slug) continue;
      const draw: Draw = { levels: {} };
      for (const [, level, value] of table.matchAll(/<td class="giai([1-8]|db)">([\s\S]*?)<\/td>/g)) {
        draw.levels[level === "db" ? "DB" : level] = numbersIn(value);
      }
      const codes = region === "north" && table.match(/class="loaive_content">([^<]*)/);
      if (codes) draw.codes = codes[1].match(/\d+/g) ?? [];
      out[region === "north" ? "north" : (provinceKey(slug!) ?? "?" + slug)] = draw;
    }
  }
  return out;
}

const fingerprint = (d: Draw) =>
  JSON.stringify(Object.keys(d.levels).sort().map((k) => [k, [...d.levels[k]].sort()]));
const codeList = (d?: Draw) => (d?.codes ?? []).map(Number).sort((a, b) => a - b).join();

/** xskt.com.vn is read twice (page and feed); Minh Ngọc is a separate website. */
export type Sources = { minhNgoc: DrawSet; page: DrawSet; feed: DrawSet };

export type Merged = {
  draws: DrawSet;
  /** Finished draws whose numbers differ between sources: never used. */
  conflicts: string[];
  /** Draws that only one of the two websites has. Used, but the report says so. */
  oneSite: string[];
  /** Some province listed for the day is unfinished or has a name we don't know. */
  unsettled: boolean;
};

export function mergeDraws({ minhNgoc, page, feed }: Sources, region: Region): Merged {
  const merged: Merged = { draws: {}, conflicts: [], oneSite: [], unsettled: false };
  for (const key of new Set([minhNgoc, page, feed].flatMap((s) => Object.keys(s)))) {
    const finished = (s: DrawSet) => (s[key] && isComplete(s[key], region) ? [s[key]] : []);
    const first = finished(minhNgoc);
    const second = [...finished(page), ...finished(feed)];
    const done = [...first, ...second];
    if (done.length === 0 || key.startsWith("?")) {
      merged.unsettled = true;
    } else if (new Set(done.map(fingerprint)).size > 1) {
      merged.conflicts.push(key);
    } else {
      // Serial codes the sites disagree on are left out: the report then asks to check by hand.
      const lists = [...new Set([codeList(minhNgoc[key]), codeList(page[key])].filter(Boolean))];
      merged.draws[key] = { levels: done[0].levels, codes: lists.length === 1 ? lists[0].split(",") : [] };
      if (first.length === 0 || second.length === 0) merged.oneSite.push(key);
    }
  }
  return merged;
}

export type VietlottDraw = { date: string; result: number[] };

/** The file is read from its tail, so the first line may be cut and is skipped if unreadable. */
export function parseVietlott(jsonl: string, game: "mega" | "power"): VietlottDraw[] {
  const size = game === "mega" ? 6 : 7;
  const max = game === "mega" ? 45 : 55;
  const out: VietlottDraw[] = [];
  for (const line of jsonl.split("\n")) {
    try {
      const row = JSON.parse(line);
      const valid =
        /^\d{4}-\d{2}-\d{2}$/.test(row.date) &&
        Array.isArray(row.result) &&
        row.result.length === size &&
        new Set(row.result).size === size &&
        row.result.every((n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= max);
      if (valid) out.push({ date: row.date, result: row.result });
    } catch {
      // cut or blank line
    }
  }
  return out;
}

// ---------------------------------------------------------------- prizes

// Tây Ninh lottery company, xosotayninh.com.vn/trung-thuong/co-cau-giai-thuong. 10,000 VND ticket.
const SOUTH_AMOUNT: Record<string, number> = {
  DB: 2_000_000_000, "1": 30_000_000, "2": 15_000_000, "3": 10_000_000, "4": 3_000_000,
  "5": 1_000_000, "6": 400_000, "7": 200_000, "8": 100_000,
};
// Thủ Đô lottery company, xosothudo.com.vn, plan from 01/04/2026. 10,000 VND ticket.
const NORTH_AMOUNT: Record<string, number> = {
  "1": 10_000_000, "2": 5_000_000, "3": 1_000_000, "4": 400_000, "5": 200_000, "6": 100_000, "7": 40_000,
};
const PRIZE_NAME: Record<string, string> = {
  DB: "Special prize (Đặc biệt)", "1": "1st prize (Giải nhất)", "2": "2nd prize (Giải nhì)", "3": "3rd prize (Giải ba)",
  "4": "4th prize (Giải tư)", "5": "5th prize (Giải năm)", "6": "6th prize (Giải sáu)", "7": "7th prize (Giải bảy)",
  "8": "8th prize (Giải tám)",
};

function lowerPrizes(number: string, draw: Draw, amounts: Record<string, number>): Prize[] {
  const prizes: Prize[] = [];
  for (const level of Object.keys(amounts)) {
    if (level === "DB") continue;
    for (const drawn of draw.levels[level]) {
      if (number.endsWith(drawn)) prizes.push({ name: PRIZE_NAME[level], amount: amounts[level] });
    }
  }
  return prizes;
}

function southPrizes(number: string, draw: Draw): Prize[] {
  const special = draw.levels.DB[0];
  const wrong = [...number].map((d, i) => (d === special[i] ? -1 : i)).filter((i) => i >= 0);
  const prizes: Prize[] = [];
  if (wrong.length === 0) prizes.push({ name: PRIZE_NAME.DB, amount: SOUTH_AMOUNT.DB });
  else if (wrong.length === 1 && wrong[0] === 0) prizes.push({ name: "Special runner-up (Phụ đặc biệt)", amount: 50_000_000 });
  else if (wrong.length === 1) prizes.push({ name: "Consolation (Khuyến khích)", amount: 6_000_000 });
  return [...prizes, ...lowerPrizes(number, draw, SOUTH_AMOUNT)];
}

function northPrizes(number: string, code: string, draw: Draw): Prize[] {
  const special = draw.levels.DB[0];
  const prizes: Prize[] = [];
  if (number === special) {
    const codes = draw.codes ?? [];
    if (code && codes.length > 0) {
      prizes.push(
        codes.some((c) => Number(c) === Number(code))
          ? { name: PRIZE_NAME.DB, amount: 500_000_000 }
          : { name: "Special runner-up (Phụ đặc biệt)", amount: 25_000_000 },
      );
    } else {
      prizes.push({
        name: "Special prize number (Đặc biệt)",
        amount: null,
        note:
          "check the serial code on the ticket: 500,000,000 VND if it matches, 25,000,000 VND if not." +
          (codes.length > 0 ? ` Winning codes: ${codes.join(", ")}` : ""),
      });
    }
  } else if (number.slice(-2) === special.slice(-2)) {
    prizes.push({ name: "Consolation (Khuyến khích)", amount: 40_000 });
  }
  return [...prizes, ...lowerPrizes(number, draw, NORTH_AMOUNT)];
}

/** Vietlott pays only the highest prize on a line. Jackpots grow, so they have no fixed amount. */
function vietlottPrizes(numbers: string, game: "mega" | "power", result: number[]): Prize[] {
  const main = new Set(result.slice(0, 6));
  const picks = numbers.split(" ").map(Number);
  const hits = picks.filter((n) => main.has(n)).length;
  const note = "amount changes every draw, see vietlott.vn";
  if (hits === 6) return [{ name: game === "mega" ? "Jackpot" : "Jackpot 1", amount: null, note }];
  if (game === "power" && hits === 5 && picks.includes(result[6])) return [{ name: "Jackpot 2", amount: null, note }];
  const amounts: Record<number, number> =
    game === "mega" ? { 5: 10_000_000, 4: 300_000, 3: 30_000 } : { 5: 40_000_000, 4: 500_000, 3: 50_000 };
  const names: Record<number, string> = { 5: PRIZE_NAME["1"], 4: PRIZE_NAME["2"], 3: PRIZE_NAME["3"] };
  return amounts[hits] ? [{ name: names[hits], amount: amounts[hits] }] : [];
}

const outcome = (prizes: Prize[]): Outcome =>
  prizes.length === 0
    ? { status: "lost" }
    : { status: "won", prizes, total: prizes.reduce((sum, p) => sum + (p.amount ?? 0), 0) };

export function checkTraditional(t: Ticket, merged: Merged): Outcome {
  const key = t.game === "north" ? "north" : t.province;
  if (merged.conflicts.includes(key)) return { status: "pending", reason: "the result sites disagree" };
  const draw = merged.draws[key];
  if (draw) {
    const found = outcome(t.game === "north" ? northPrizes(t.numbers, t.code, draw) : southPrizes(t.numbers, draw));
    return merged.oneSite.includes(key) ? ({ ...found, oneSite: true } as Outcome) : found;
  }
  // Other provinces in the region have finished: probably the wrong date or province on the ticket.
  // The North draws daily, so a missing North result always means "not yet".
  if (t.game !== "north" && !merged.unsettled && Object.keys(merged.draws).length >= 2) return { status: "no-draw" };
  return { status: "pending", reason: "results not published yet" };
}

export function checkVietlott(t: Ticket, draws: VietlottDraw[]): Outcome {
  const game = t.game as "mega" | "power";
  const matching = draws.filter((d) => d.date === t.drawDate);
  if (matching.length === 1) return outcome(vietlottPrizes(t.numbers, game, matching[0].result));
  if (matching.length > 1) return { status: "pending", reason: "the source lists two draws for that date" };
  if (draws.some((d) => d.date < t.drawDate) && draws.some((d) => d.date > t.drawDate)) return { status: "no-draw" };
  return { status: "pending", reason: "results not published yet" };
}

// ---------------------------------------------------------------- messages

export const money = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ",") + " VND";

export function buildReport(items: (Lot & { outcome: Outcome })[]): string {
  const lines: string[] = [];
  const pick = (status: Outcome["status"]) => items.filter((i) => i.outcome.status === status);

  const won = pick("won");
  if (won.length > 0) {
    const count = won.reduce((sum, { quantity }) => sum + quantity, 0);
    lines.push(count === 1 ? "🎉 YOU WON" : `🎉 YOU WON on ${count} tickets`);
    for (const { ticket, quantity, outcome: o } of won) {
      if (o.status !== "won") continue;
      lines.push("", describeLot({ ticket, quantity }));
      for (const p of o.prizes) {
        lines.push(`• ${p.name}${p.amount !== null ? `: ${money(p.amount)}` : ""}${p.note ? ` (${p.note})` : ""}`);
      }
      const known = o.prizes.filter((p) => p.amount !== null).length;
      if (known > 0 && quantity > 1) {
        const rest = known < o.prizes.length ? ", plus the prize without a fixed amount" : "";
        lines.push(`Total for ${quantity} tickets: ${money(o.total * quantity)}${rest}`);
      } else if (known > 1) lines.push(`Total: ${money(o.total)}`);
    }
    lines.push("", "Prizes are for each 10,000 VND ticket, before tax. Confirm with the lottery company before you claim.");
  }

  const section = (title: string, list: typeof items, extra: (o: Outcome) => string = () => "") => {
    if (list.length === 0) return;
    if (lines.length > 0) lines.push("");
    lines.push(title, ...list.map((i) => `• ${describeLot(i)}${extra(i.outcome)}`));
  };
  section("No prize:", pick("lost"));
  section("No draw found for that place and date. Please check the ticket and send it again:", pick("no-draw"));
  section("No result yet, I will check again:", pick("pending"), (o) => (o.status === "pending" ? ` (${o.reason})` : ""));
  section(
    "⚠️ Only one results site had these, so please check them yourself:",
    items.filter((i) => "oneSite" in i.outcome && i.outcome.oneSite),
  );
  lines.push("", "🔗 Check again yourself:", ...linksFor(items.map(({ ticket }) => ticket)));
  return lines.join("\n");
}
