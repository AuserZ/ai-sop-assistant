import type { Metadata } from "next";
import { DraftingWorkspace } from "@/components/drafting/drafting-workspace";

export const metadata: Metadata = { title: "SOP Drafting | AI SOP Assistant" };

export default function DraftingPage() {
  return <DraftingWorkspace />;
}
