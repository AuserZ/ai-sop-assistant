import { requireCurrentAccount } from "../auth/authorization";
import { authErrorResponse, AuthFailure } from "../auth/errors";
import { requireMutationOrigin } from "../auth/http";
import { consumeRateLimit } from "../auth/rate-limit";
import { getDatabase } from "../db/client";
import { IngestionStageError } from "../ingestion/contracts";
import { extractDocxStructure } from "../ingestion/docx";
import { extractPdfNativeText } from "../ingestion/extract";
import type { JobDatabase } from "../jobs/service";
import {
  chatControlCharacterPattern,
  chatRateLimits,
  chatReferenceBounds,
  type ChatReferenceExtractionResult,
  type ChatReferenceFileKind,
} from "./contracts";

type Environment = Readonly<Record<string, string | undefined>>;

const referenceFileKindByExtension: Readonly<Record<string, ChatReferenceFileKind>> = {
  pdf: "pdf",
  docx: "docx",
  txt: "txt",
  md: "md",
};

const zipLocalFileHeader = 0x04034b50;

export function resolveReferenceFileKind(fileName: string): ChatReferenceFileKind | null {
  const extension = fileName.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  return extension ? (referenceFileKindByExtension[extension] ?? null) : null;
}

export function normalizeReferenceFileName(rawName: string): string | null {
  const baseName = rawName.split(/[\\/]/).pop()?.trim() ?? "";
  if (!baseName || chatControlCharacterPattern.test(baseName)) return null;
  return baseName.slice(-chatReferenceBounds.maximumFileNameChars);
}

/** Keeps newlines and tabs so structure survives; strips every other control character. */
export function normalizeReferenceText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function decodeStrictUtf8(bytes: Buffer): string {
  if (bytes.includes(0)) throw new AuthFailure("ATTACHMENT_UNREADABLE", 422);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new AuthFailure("ATTACHMENT_UNREADABLE", 422);
  }
}

export async function extractReferenceText(
  kind: ChatReferenceFileKind,
  bytes: Buffer,
  options: { fetchImpl?: typeof fetch; env?: Environment; signal?: AbortSignal } = {},
): Promise<string> {
  try {
    switch (kind) {
      case "txt":
      case "md":
        return decodeStrictUtf8(bytes);
      case "docx":
        if (bytes.length < 4 || bytes.readUInt32LE(0) !== zipLocalFileHeader) {
          throw new AuthFailure("ATTACHMENT_TYPE_MISMATCH", 415);
        }
        return (await extractDocxStructure(bytes, options.signal)).normalizedText;
      case "pdf":
        if (bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
          throw new AuthFailure("ATTACHMENT_TYPE_MISMATCH", 415);
        }
        return await extractPdfNativeText(bytes, {
          maximumPages: chatReferenceBounds.maximumPdfPages,
          fetchImpl: options.fetchImpl,
          env: options.env,
          signal: options.signal,
        });
    }
  } catch (error) {
    if (error instanceof AuthFailure) throw error;
    if (error instanceof IngestionStageError && error.transient) {
      throw new AuthFailure("ATTACHMENT_EXTRACTION_UNAVAILABLE", 503);
    }
    throw new AuthFailure("ATTACHMENT_UNREADABLE", 422);
  }
}

export function boundReferenceExtraction(fileName: string, rawText: string): ChatReferenceExtractionResult {
  const normalized = normalizeReferenceText(rawText);
  if (!normalized) throw new AuthFailure("ATTACHMENT_NO_TEXT", 422);
  const truncated = normalized.length > chatReferenceBounds.maximumTextChars;
  const text = truncated ? normalized.slice(0, chatReferenceBounds.maximumTextChars).trim() : normalized;
  return { fileName, text, truncated };
}

async function readBoundedRequestBytes(request: Request, maximumBytes: number): Promise<Buffer> {
  const statedSize = request.headers.get("content-length");
  if (statedSize && (!/^\d+$/.test(statedSize) || Number(statedSize) > maximumBytes)) {
    throw new AuthFailure("ATTACHMENT_TOO_LARGE", 413);
  }
  if (!request.body) throw new AuthFailure("INVALID_INPUT", 400);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maximumBytes) {
        await reader.cancel();
        throw new AuthFailure("ATTACHMENT_TOO_LARGE", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, totalBytes);
}

/**
 * Extracts text from a user-supplied file so it can shape the SOP search query. Nothing is stored
 * here; the text is returned to the browser and only persisted if the user sends it with a question.
 */
export async function handleExtractChatReference(
  request: Request,
  options: { database?: JobDatabase; fetchImpl?: typeof fetch; env?: Environment } = {},
) {
  try {
    requireMutationOrigin(request, undefined, "multipart/form-data");
    const database = options.database ?? getDatabase();
    const account = await requireCurrentAccount(request.headers, database);
    await consumeRateLimit("chat:attach", account.id, chatRateLimits.attach, database);
    const contentType = request.headers.get("content-type") ?? "";

    const bodyBytes = await readBoundedRequestBytes(
      request,
      chatReferenceBounds.maximumFileBytes + chatReferenceBounds.maximumMultipartOverheadBytes,
    );
    let form: FormData;
    try {
      form = await new Response(new Uint8Array(bodyBytes), { headers: { "content-type": contentType } }).formData();
    } catch {
      throw new AuthFailure("INVALID_INPUT", 400);
    }

    const uploaded = form.getAll("file");
    if (uploaded.length !== 1 || !(uploaded[0] instanceof File)) throw new AuthFailure("INVALID_INPUT", 400);
    const file = uploaded[0];
    if (file.size === 0) throw new AuthFailure("ATTACHMENT_NO_TEXT", 422);
    if (file.size > chatReferenceBounds.maximumFileBytes) throw new AuthFailure("ATTACHMENT_TOO_LARGE", 413);

    const fileName = normalizeReferenceFileName(file.name);
    if (!fileName) throw new AuthFailure("INVALID_INPUT", 400);
    const kind = resolveReferenceFileKind(fileName);
    if (!kind) throw new AuthFailure("ATTACHMENT_TYPE_UNSUPPORTED", 415);

    const rawText = await extractReferenceText(kind, Buffer.from(await file.arrayBuffer()), {
      fetchImpl: options.fetchImpl,
      env: options.env,
      signal: request.signal,
    });
    return Response.json(boundReferenceExtraction(fileName, rawText), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}
