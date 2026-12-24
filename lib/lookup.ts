// Downloads the results for some tickets and checks them, once. Used when a ticket is sent after its
// draw and by the evening check. Anything not settled is "pending" and gets checked again later.
import {
  checkTraditional, checkVietlott, mergeDraws, parseMinhNgoc, parsePage, parseRss, parseVietlott,
  type Outcome, type Sources, type VietlottDraw,
} from "./results.ts";
import type { Region, Ticket } from "./tickets.ts";

const SITE: Record<Region, { minhNgoc: string; page: string; feed: string }> = {
  north: { minhNgoc: "mien-bac", page: "xsmb", feed: "mien-bac-xsmb" },
  central: { minhNgoc: "mien-trung", page: "xsmt", feed: "mien-trung-xsmt" },
  south: { minhNgoc: "mien-nam", page: "xsmn", feed: "mien-nam-xsmn" },
};
const VIETLOTT = "https://raw.githubusercontent.com/vietvudanh/vietlott-data/main/data/";

const pad = (n: number) => String(n).padStart(2, "0");

/** Results are out by 19:30, the time of the evening check. */
export function drawIsOver(drawDate: string, today: string, time: string): boolean {
  return drawDate < today || (drawDate === today && time >= "19:30");
}

type Step = <T>(name: string, run: () => Promise<T>) => Promise<T>;
/** Must return "" on any failure, so a source that is down never reads as "no prize". */
type Download = (url: string, headers?: Record<string, string>) => Promise<string>;

export async function lookup(tickets: Ticket[], step: Step, download: Download): Promise<Outcome[]> {
  const isVietlott = (t: Ticket) => t.game === "mega" || t.game === "power";
  const keyOf = (t: Ticket) => (isVietlott(t) ? t.game : `${t.game}-${t.drawDate}`);
  const checks = new Map<string, (t: Ticket) => Outcome>();
  const firstOfGroup = [...new Map(tickets.map((t) => [keyOf(t), t])).entries()];

  await Promise.all(
    firstOfGroup.map(async ([key, { game, drawDate }]) => {
      try {
        if (game === "mega" || game === "power") {
          // The last 6 KB hold several months of draws. "identity" is needed: a cut gzip file can't be read.
          const draws: VietlottDraw[] = await step(`look-up-${key}`, async () =>
            parseVietlott(
              await download(`${VIETLOTT}${game === "mega" ? "power645" : "power655"}.jsonl`, {
                Range: "bytes=-6000",
                "Accept-Encoding": "identity",
              }),
              game,
            ),
          );
          checks.set(key, (t) => checkVietlott(t, draws));
          return;
        }
        const [y, m, d] = drawDate.split("-").map(Number);
        const sources: Sources = await step(`look-up-${key}`, async () => {
          const [minhNgoc, page, feed] = await Promise.all([
            download(`https://www.minhngoc.net/ket-qua-xo-so/${SITE[game].minhNgoc}/${pad(d)}-${pad(m)}-${y}.html`),
            download(`https://xskt.com.vn/${SITE[game].page}/ngay-${d}-${m}-${y}`),
            download(`https://xskt.com.vn/rss-feed/${SITE[game].feed}.rss`),
          ]);
          return {
            minhNgoc: parseMinhNgoc(minhNgoc, game, drawDate),
            page: parsePage(page, game, drawDate),
            feed: parseRss(feed, game, drawDate),
          };
        });
        const merged = mergeDraws(sources, game);
        checks.set(key, (t) => checkTraditional(t, merged));
      } catch {
        // left out of checks: reported as pending below
      }
    }),
  );
  return tickets.map((t) => checks.get(keyOf(t))?.(t) ?? { status: "pending", reason: "I could not reach the results" });
}
