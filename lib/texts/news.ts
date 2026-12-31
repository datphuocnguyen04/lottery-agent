// What the bot tells everybody once after an upgrade.
import type { Language } from "./index.ts";

/**
 * Replace this for every change that people notice, with a new id. After the next deploy, everybody who has not
 * seen that id is told. A change that nobody notices leaves it as it is, and nobody is told anything.
 */
export const NEWS: { id: string } & Record<Language, string> = {
  id: "2026-12-31 vietlott guide",
  en: [
    "🆕 The bot has been upgraded:",
    "• New guide for Mega 6/45 and Power 6/55: /vietlott",
    "• If you send a ticket again while it waits for its result, you now get one answer for all of them, not a second one in the evening.",
  ].join("\n"),
  vi: [
    "🆕 Bot vừa được nâng cấp:",
    "• Có hướng dẫn mới cho Mega 6/45 và Power 6/55: /vietlott",
    "• Nếu bạn gửi lại một vé đang chờ kết quả, giờ bạn chỉ nhận một câu trả lời cho tất cả, không bị nhắn lại vào buổi tối.",
  ].join("\n"),
};
