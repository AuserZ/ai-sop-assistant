import { handleExtractChatReference } from "@/server/chat/reference";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handleExtractChatReference(request);
}
