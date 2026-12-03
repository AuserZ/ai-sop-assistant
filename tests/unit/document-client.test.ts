import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listLibraryDocuments, processUpload } from "../../src/components/documents/client";

const document = { id: randomUUID(), title: "Synthetic upload", fileName: "synthetic.pdf", mimeType: "application/pdf",
  sizeBytes: 1, sha256: "0".repeat(64), uploadStatus: "ACCEPTED", status: "UPLOADED", failureCode: null,
  job: { id: randomUUID(), state: "WAITING_FOR_PIPELINE" } };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.spyOn(AbortSignal, "timeout").mockImplementation((milliseconds) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException("Request timed out", "TimeoutError")), milliseconds);
    return controller.signal;
  });
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("D2 bounded document metadata requests", () => {
  it("accepts a valid response at29s within the server's30s storage window", async () => {
    vi.stubGlobal("fetch", vi.fn((_input: unknown, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
      const signal = init?.signal;
      const responseTimer = setTimeout(() => {
        signal?.removeEventListener("abort", abort);
        resolve(Response.json({ document }));
      }, 29_000);
      const abort = () => { clearTimeout(responseTimer); reject(signal?.reason); };
      signal?.addEventListener("abort", abort, { once: true });
    })));
    const outcome = processUpload(document.id, new AbortController().signal).then(
      (value) => ({ accepted: true, document: value.document }), () => ({ accepted: false }),
    );
    await vi.advanceTimersByTimeAsync(29_000);
    expect(await outcome).toMatchObject({ accepted: true, document });
  });

  it("aborts an unavailable service after allowing the server's30s window", async () => {
    vi.stubGlobal("fetch", vi.fn((_input: unknown, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
    })));
    let settled = false;
    const outcome = processUpload(document.id, new AbortController().signal).then(
      () => "unexpected success", (error: unknown) => error,
    ).finally(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(await outcome).toMatchObject({ name: "TimeoutError" });
  });

  it("D6 parses versioned library responses with previousVersions and pendingReplacement", async () => {
    const groupId = randomUUID();
    const v2Id = randomUUID();
    const v1Id = groupId;
    const nowIso = "2026-12-03T02:00:00.000Z";
    const earlierIso = "2026-12-01T02:00:00.000Z";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          items: [
            {
              id: v2Id,
              versionGroupId: groupId,
              versionNumber: 2,
              replacesDocumentId: v1Id,
              title: "SOP Handling Customer",
              fileName: "sop-handling-customer-v2.pdf",
              mimeType: "application/pdf",
              fileType: "PDF",
              sizeBytes: 1200,
              uploaderName: "Synthetic Admin",
              uploadedAt: nowIso,
              verifiedAt: nowIso,
              deletedAt: null,
              status: "ACTIVE",
              diagnostics: null,
              pendingReplacement: null,
              previousVersions: [
                {
                  id: v1Id,
                  versionNumber: 1,
                  title: "SOP Handling Customer",
                  fileName: "sop-handling-customer-v1.pdf",
                  mimeType: "application/pdf",
                  fileType: "PDF",
                  sizeBytes: 1024,
                  uploaderName: "Synthetic Admin",
                  uploadedAt: earlierIso,
                  verifiedAt: earlierIso,
                  supersededAt: nowIso,
                  status: "SUPERSEDED",
                },
              ],
            },
          ],
          nextCursor: null,
        }),
      ),
    );
    const result = await listLibraryDocuments({ q: "Handling Customer" }, new AbortController().signal);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.versionNumber).toBe(2);
    expect(result.items[0]?.previousVersions).toHaveLength(1);
    expect(result.items[0]?.previousVersions[0]?.id).toBe(v1Id);
    expect(result.items[0]?.previousVersions[0]?.status).toBe("SUPERSEDED");
  });
});
