import { handleExportAdminChatLogCsv } from "../../../../server/chat/log-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return handleExportAdminChatLogCsv(request);
}
