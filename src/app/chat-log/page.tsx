import type { Metadata } from "next";
import { ChatLogPanel } from "@/components/chat-log/chat-log-panel";

export const metadata: Metadata = { title: "Chat Log | AI SOP Assistant" };

export default function ChatLogPage() {
  return <ChatLogPanel />;
}
