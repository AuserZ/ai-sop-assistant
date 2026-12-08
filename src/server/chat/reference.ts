import { requireCurrentAccount } from "../auth/authorization";
import { authErrorResponse, AuthFailure } from "../auth/errors";
import { requireMutationOrigin } from "../auth/http";
import { consumeRateLimit } from "../auth/rate-limit";
import { getDatabase } from "../db/client";
import { IngestionStageError } from "../ingestion/contracts";
import { extractDocxStructure } from "../ingestion/docx";
import {
  extractOfficeText,
  extractPdfNativeText,
  type OfficeTextFormat,
  renderPdfPagePng,
} from "../ingestion/extract";
import type { JobDatabase } from "../jobs/service";
import {
  chatControlCharacterPattern,
  chatRateLimits,
  chatReferenceBounds,
  chatReferenceFileKinds,
  type ChatReferenceExtractionResult,
  type ChatReferenceFileKind,
} from "./contracts";
import { describeReferenceImages, type ReferenceImageMimeType } from "./vision";

type Environment = Readonly<Record<string, string | undefined>>;

const referenceFileKindByExtension: Readonly<Record<string, ChatReferenceFileKind>> = Object.fromEntries(
  chatReferenceFileKinds.map((kind) => [kind, kind]),
);

const zipLocalFileHeader = 0x04034b50;
const ole2CompoundFileHeader = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const officeFormatsByKind: Partial<Record<ChatReferenceFileKind, OfficeTextFormat>> = {
  doc: "doc",
  xls: "xls",
  xlsx: "xlsx",
  ppt: "ppt",
  pptx: "pptx",
};

const legacyOfficeKinds: ReadonlySet<ChatReferenceFileKind> = new Set(["doc", "xls", "ppt"]);

function startsWithZipHeader(bytes: Buffer): boolean {
  return bytes.length >= 4 && bytes.readUInt32LE(0) === zipLocalFileHeader;
}

function detectImageMimeType(kind: ChatReferenceFileKind, bytes: Buffer): ReferenceImageMimeType | null {
  if (kind === "png") return bytes.subarray(0, 8).equals(pngSignature) ? "image/png" : null;
  if (kind === "jpg" || kind === "jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? "image/jpeg" : null;
  }
  if (kind === "webp") {
    const isWebp = bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
      bytes.subarray(8, 12).toString("ascii") === "WEBP";
    return isWebp ? "image/webp" : null;
  }
  return null;
}

function countVisibleCharacters(text: string): number {
  return text.replace(/\s/g, "").length;
}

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

export type ReferenceTextExtraction = { text: string; partial: boolean };

type ExtractionOptions = { fetchImpl?: typeof fetch; env?: Environment; signal?: AbortSignal };

async function describeScannedPdf(bytes: Buffer, pageCount: number, options: ExtractionOptions) {
  const pagesToDescribe = Math.min(pageCount, chatReferenceBounds.maximumScannedPdfPagesForVision);
  const pageImages = [];
  for (let pageIndex = 1; pageIndex <= pagesToDescribe; pageIndex += 1) {
    const pngBytes = await renderPdfPagePng(bytes, pageIndex, {
      dpi: chatReferenceBounds.scannedPdfRenderDpi,
      maximumBytes: chatReferenceBounds.maximumRenderedPageBytes,
      ...options,
    });
    pageImages.push({ mimeType: "image/png" as const, bytes: pngBytes });
  }
  return {
    text: await describeReferenceImages(pageImages, options),
    partial: pageCount > pagesToDescribe,
  };
}

export async function extractReferenceText(
  kind: ChatReferenceFileKind,
  bytes: Buffer,
  options: ExtractionOptions = {},
): Promise<ReferenceTextExtraction> {
  try {
    const officeFormat = officeFormatsByKind[kind];
    if (officeFormat) {
      const signatureMatches = legacyOfficeKinds.has(kind)
        ? bytes.subarray(0, 8).equals(ole2CompoundFileHeader)
        : startsWithZipHeader(bytes);
      if (!signatureMatches) throw new AuthFailure("ATTACHMENT_TYPE_MISMATCH", 415);
      const office = await extractOfficeText(bytes, officeFormat, {
        maximumPages: chatReferenceBounds.maximumOfficePages,
        ...options,
      });
      return { text: office.text, partial: office.pagesExtracted < office.pageCount };
    }

    switch (kind) {
      case "txt":
      case "md":
        return { text: decodeStrictUtf8(bytes), partial: false };
      case "docx":
        if (!startsWithZipHeader(bytes)) throw new AuthFailure("ATTACHMENT_TYPE_MISMATCH", 415);
        return { text: (await extractDocxStructure(bytes, options.signal)).normalizedText, partial: false };
      case "pdf": {
        if (bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
          throw new AuthFailure("ATTACHMENT_TYPE_MISMATCH", 415);
        }
        const native = await extractPdfNativeText(bytes, { maximumPages: chatReferenceBounds.maximumPdfPages, ...options });
        if (countVisibleCharacters(native.text) >= chatReferenceBounds.scannedPdfMinimumTextChars) {
          return { text: native.text, partial: false };
        }
        return await describeScannedPdf(bytes, native.pageCount, options);
      }
      default: {
        const mimeType = detectImageMimeType(kind, bytes);
        if (!mimeType) throw new AuthFailure("ATTACHMENT_TYPE_MISMATCH", 415);
        return { text: await describeReferenceImages([{ mimeType, bytes }], options), partial: false };
      }
    }
  } catch (error) {
    if (error instanceof AuthFailure) throw error;
    if (error instanceof IngestionStageError && error.transient) {
      throw new AuthFailure("ATTACHMENT_EXTRACTION_UNAVAILABLE", 503);
    }
    throw new AuthFailure("ATTACHMENT_UNREADABLE", 422);
  }
}

export function boundReferenceExtraction(
  fileName: string,
  rawText: string,
  sourcePartial = false,
): ChatReferenceExtractionResult {
  const normalized = normalizeReferenceText(rawText);
  if (!normalized) throw new AuthFailure("ATTACHMENT_NO_TEXT", 422);
  const overTextBound = normalized.length > chatReferenceBounds.maximumTextChars;
  const text = overTextBound ? normalized.slice(0, chatReferenceBounds.maximumTextChars).trim() : normalized;
  return { fileName, text, truncated: overTextBound || sourcePartial };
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
 * Extracts text from a user-supplied file so it can shape the SOP search query. Images and scanned PDFs
 * are described by the vision model. The file itself is never stored; only the resulting text is returned
 * to the browser and persisted if the user sends it with a question.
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

    const extraction = await extractReferenceText(kind, Buffer.from(await file.arrayBuffer()), {
      fetchImpl: options.fetchImpl,
      env: options.env,
      signal: request.signal,
    });
    return Response.json(boundReferenceExtraction(fileName, extraction.text, extraction.partial), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return authErrorResponse(error);
  }
}
