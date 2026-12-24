// Downloads the results for some tickets and checks them, once. Used when a ticket is sent after its
// draw and by the evening check. Anything not settled is "pending" and gets checked again later.
import {
  checkTraditional, checkVietlott, mergeDraws, parseMinhNgoc, parsePage, parseRss, parseVietlott,
  type Outcome,
} from "./results.ts";
import type { Game, Region, Ticket, VietlottGame } from "./tickets.ts";

const SITE: Record<Region, { minhNgoc: string; page: string; feed: string }> = {
  north: { minhNgoc: "mien-bac", page: "xsmb", feed: "mien-bac-xsmb" },
  central: { minhNgoc: "mien-trung", page: "xsmt", feed: "mien-trung-xsmt" },
  south: { minhNgoc: "mien-nam", page: "xsmn", feed: "mien-nam-xsmn" },
};
const VIETLOTT = "https://raw.githubusercontent.com/vietvudanh/vietlott-data/main/data/";
const VIETLOTT_TAIL_BYTES = 6000;
/** Vietnam time, when the first evening check runs. The last draws, North and Vietlott, start after 18:00. */
export const RESULTS_OUT_AT = "19:00";

const pad = (n: number) => String(n).padStart(2, "0");

export function drawIsOver(drawDate: string, today: string, time: string): boolean {
  return drawDate < today || (drawDate === today && time >= RESULTS_OUT_AT);
}

/** Must return "" on any failure, so a source that is down never reads as "no prize". */
type Download = (url: string, headers?: Record<string, string>) => Promise<string>;
type Check = (ticket: Ticket) => Outcome;

export async function lookup(tickets: Ticket[], download: Download): Promise<Outcome[]> {
  const checks = new Map<string, Check>();
  const firstOfGroup = new Map(tickets.map((t) => [groupKey(t), t]));

  await Promise.all(
    [...firstOfGroup].map(async ([key, { game, drawDate }]) => {
      try {
        checks.set(key, isVietlott(game) ? await vietlottCheck(game, download) : await traditionalCheck(game, drawDate, download));
      } catch (error) {
        console.error(`could not read the results for ${key}:`, (error as Error).message); // its tickets stay pending
      }
    }),
  );
  return tickets.map((t) => checks.get(groupKey(t))?.(t) ?? { status: "pending", reason: "I could not reach the results" });
}

const isVietlott = (game: Game): game is VietlottGame => game === "mega" || game === "power";
/** Tickets with the same key are checked with the same downloads. */
const groupKey = ({ game, drawDate }: Ticket) => (isVietlott(game) ? game : `${game}-${drawDate}`);

async function vietlottCheck(game: VietlottGame, download: Download): Promise<Check> {
  const file = game === "mega" ? "power645" : "power655";
  // The end of the file holds several months of draws. "identity" is needed: a cut gzip file can't be read.
  const text = await download(`${VIETLOTT}${file}.jsonl`, { Range: `bytes=-${VIETLOTT_TAIL_BYTES}`, "Accept-Encoding": "identity" });
  const draws = parseVietlott(text, game);
  return (ticket) => checkVietlott(ticket, draws);
}

async function traditionalCheck(region: Region, drawDate: string, download: Download): Promise<Check> {
  const [y, m, d] = drawDate.split("-").map(Number);
  const site = SITE[region];
  const [minhNgoc, page, feed] = await Promise.all([
    download(`https://www.minhngoc.net/ket-qua-xo-so/${site.minhNgoc}/${pad(d)}-${pad(m)}-${y}.html`),
    download(`https://xskt.com.vn/${site.page}/ngay-${d}-${m}-${y}`),
    download(`https://xskt.com.vn/rss-feed/${site.feed}.rss`),
  ]);
  const sources = {
    minhNgoc: parseMinhNgoc(minhNgoc, region, drawDate),
    page: parsePage(page, region, drawDate),
    feed: parseRss(feed, region, drawDate),
  };
  const merged = mergeDraws(sources, region);
  return (ticket) => checkTraditional(ticket, merged);
}
