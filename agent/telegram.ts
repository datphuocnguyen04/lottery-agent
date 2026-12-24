// Telegram calls. The bot token is part of every address, so no address or raw error may leave this file.
import type { MenuEntry } from "./guide.ts";
import type { MenuOwner } from "./people.ts";

const MAX_TEXT = 4000; // Telegram allows 4096
const JUST_NOW_SECONDS = 15 * 60;

export type Telegram = ReturnType<typeof telegram>;
export type WebhookInfo = { url?: string; pending_update_count?: number; last_error_date?: number; last_error_message?: string };

/** The person has blocked the bot or deleted their Telegram account, so trying again does not help. */
export class UnreachableError extends Error {}

/** Splits at line breaks, so a long list never loses its end. */
export function splitText(text: string, max = MAX_TEXT): string[] {
  const parts: string[] = [];
  let part = "";
  for (const line of text.split("\n")) {
    if (part && part.length + 1 + line.length > max) {
      parts.push(part);
      part = "";
    }
    part = part ? `${part}\n${line}` : line;
  }
  return [...parts, part].filter((p) => p.trim());
}

export function telegram(token: string, request: typeof fetch = fetch, pause = (ms: number) => new Promise((r) => setTimeout(r, ms))) {
  async function fetchSafely(what: string, url: string, init: RequestInit): Promise<Response> {
    try {
      return await request(url, { ...init, signal: AbortSignal.timeout(20_000) });
    } catch {
      throw new Error(`Telegram ${what}: no answer`);
    }
  }

  async function call<T>(method: string, body: object): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      let problem: string;
      let wait = attempt * 1000;
      let retry = true;
      let unreachable = false;
      try {
        const response = await fetchSafely(method, `https://api.telegram.org/bot${token}/${method}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const answer = (await response.json().catch(() => ({}))) as {
          ok?: boolean; result?: T; description?: string; parameters?: { retry_after?: number };
        };
        if (answer.ok) return answer.result as T;
        problem = `Telegram ${method}: ${response.status} ${answer.description ?? ""}`;
        retry = response.status === 429 || response.status >= 500;
        unreachable = response.status === 403;
        if (answer.parameters?.retry_after) wait = Math.min(answer.parameters.retry_after, 10) * 1000;
      } catch (error) {
        problem = (error as Error).message;
      }
      if (unreachable) throw new UnreachableError(problem);
      if (!retry || attempt === 3) throw new Error(problem);
      await pause(wait);
    }
  }

  return {
    call,
    async send(chatId: string, text: string, { silent = false } = {}): Promise<void> {
      for (const part of splitText(text)) {
        await call("sendMessage", { chat_id: chatId, text: part, link_preview_options: { is_disabled: true }, disable_notification: silent });
      }
    },
    /** Fails if Telegram does not deliver messages to this address. */
    async checkDelivery(address: string): Promise<void> {
      const hook = await call<WebhookInfo>("getWebhookInfo", {});
      if (hook.url !== address) throw new Error("Telegram delivers the messages somewhere else");
      // Telegram keeps showing its last error when everything works again. So it counts only while messages are waiting.
      const secondsAgo = Date.now() / 1000 - (hook.last_error_date ?? 0);
      if (hook.pending_update_count && secondsAgo < JUST_NOW_SECONDS) {
        throw new Error(`Telegram cannot deliver messages: ${hook.last_error_message}`);
      }
    },
    /** Telegram looks for the person's own menu first, then for the one of their app's language, then for the rest. */
    async setMenu(commands: MenuEntry[], owner: MenuOwner): Promise<void> {
      const whose = "chat" in owner ? { scope: { type: "chat", chat_id: owner.chat } } : { language_code: owner.appLanguage };
      await call("setMyCommands", { commands, ...whose });
    },
    async openFile(fileId: string): Promise<{ data: Buffer; type: string }> {
      const file = await call<{ file_path?: string }>("getFile", { file_id: fileId });
      if (!file.file_path) throw new Error("Telegram getFile: no path");
      const response = await fetchSafely("download", `https://api.telegram.org/file/bot${token}/${file.file_path}`, {});
      if (!response.ok) throw new Error(`Telegram download: ${response.status}`);
      const ending = file.file_path.split(".").at(-1)!.toLowerCase();
      const type = ({ png: "image/png", webp: "image/webp", heic: "image/heic", heif: "image/heif" } as Record<string, string>)[ending];
      return { data: Buffer.from(await response.arrayBuffer()), type: type ?? "image/jpeg" };
    },
  };
}
