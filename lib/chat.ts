export type ChatMessage = {
  id: string;
  conversationKey: string;
  senderId: string;
  senderName: string | null;
  body: string;
  createdAt: string;
};

export type Conversation = {
  kind: "booking" | "ride";
  id: string;
  key: string;
  title: string;
  subtitle: string;
  departureAt: string;
  memberNames?: Record<string, string>;
  canSend: boolean;
  closedReason: string | null;
};

export type ConversationSummary = Conversation & {
  lastMessage: ChatMessage | null;
  unread: number;
};

// The URL segment for each kind: private chats are "booking", group chats are "group"
export const chatPath = (kind: Conversation["kind"], id: string) =>
  `/chat/${kind === "booking" ? "booking" : "group"}/${id}`;

export const MAX_MESSAGE_LENGTH = 1000;

export function formatMessageTime(iso: string) {
  const d = new Date(iso);
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString()
    ? time
    : `${d.toLocaleDateString(undefined, { day: "numeric", month: "short" })}, ${time}`;
}
