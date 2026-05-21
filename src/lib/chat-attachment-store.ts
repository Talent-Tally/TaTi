export type StoredChatAttachment = {
  type: "image" | "pdf" | "spreadsheet";
  name: string;
  mediaType: string;
  data: string;
};

const STORAGE_PREFIX = "tati-chat-attachments:";

function storageKey(messageId: string) {
  return `${STORAGE_PREFIX}${messageId}`;
}

export function saveMessageAttachments(messageId: string, attachments: StoredChatAttachment[]) {
  if (!messageId || attachments.length === 0) return;
  try {
    localStorage.setItem(storageKey(messageId), JSON.stringify(attachments));
  } catch {
    /* Quota exceeded or private mode — display falls back to text only. */
  }
}

export function getMessageAttachments(messageId: string): StoredChatAttachment[] {
  if (!messageId) return [];
  try {
    const raw = localStorage.getItem(storageKey(messageId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as StoredChatAttachment[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (attachment): attachment is StoredChatAttachment =>
        (attachment?.type === "image" ||
          attachment?.type === "pdf" ||
          attachment?.type === "spreadsheet") &&
        typeof attachment.name === "string" &&
        typeof attachment.mediaType === "string" &&
        typeof attachment.data === "string" &&
        attachment.data.length > 0,
    );
  } catch {
    return [];
  }
}
