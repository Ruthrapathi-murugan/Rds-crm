import "server-only";
import mongoose, { Types, type ClientSession } from "mongoose";
import type { FileCategory } from "@/lib/constants";
import { BadRequestError, ForbiddenError, NotFoundError } from "@/lib/errors";
import { connectToDatabase } from "@/lib/mongodb";
import { hasAnyPermission, hasPermission, type Permission } from "@/lib/permissions";
import { EmployeeModel } from "@/models/employee";
import { StoredFileModel } from "@/models/stored-file";
import type { SessionUser } from "@/types";

/**
 * Uploaded files (photos, bills, receipts, employee and funding documents),
 * stored in the MongoDB GridFS bucket "uploads" so no extra storage service
 * is needed. Files are checked by their actual bytes (not the browser's
 * claimed type), limited in size, and readable only by users allowed to see
 * the record they belong to.
 */

export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // stays under serverless request limits
const BUCKET = "uploads";

type Kind = "pdf" | "png" | "jpeg" | "webp";
const CONTENT_TYPES: Record<Kind, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

/** Detects the file type from its first bytes. */
export function sniffFileKind(bytes: Uint8Array): Kind | null {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return "pdf"; // %PDF-
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  if (starts(0xff, 0xd8, 0xff)) return "jpeg";
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "webp";
  return null;
}

/** Who may upload and read each category. Employees may also read files on their own employee record. */
const RULES: Record<FileCategory, { upload: Permission[]; read: Permission[]; imagesOnly?: boolean; employeeOwned?: boolean }> = {
  employee_photo: { upload: ["hr:write"], read: ["hr:read"], imagesOnly: true, employeeOwned: true },
  employee_document: { upload: ["hr:write"], read: ["hr:read"], employeeOwned: true },
  income_receipt: { upload: ["accounts:write"], read: ["accounts:read"] },
  expense_bill: { upload: ["accounts:write"], read: ["accounts:read"] },
  funding_document: { upload: ["accounts:write"], read: ["accounts:read"] },
  loan_document: { upload: ["accounts:write"], read: ["accounts:read"] },
};

function bucket() {
  const db = mongoose.connection.db;
  if (!db) throw new Error("Database is not connected");
  return new mongoose.mongo.GridFSBucket(db, { bucketName: BUCKET });
}

export type StoredFileInfo = { id: string; filename: string; contentType: string; size: number; isImage: boolean };

function toInfo(doc: { _id: Types.ObjectId; filename: string; contentType: string; size: number }): StoredFileInfo {
  return {
    id: doc._id.toString(),
    filename: doc.filename,
    contentType: doc.contentType,
    size: doc.size,
    isImage: doc.contentType.startsWith("image/"),
  };
}

function safeFilename(name: string, kind: Kind) {
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 150) || "file";
  const ext = kind === "jpeg" ? "jpg" : kind;
  return /\.[A-Za-z0-9]{2,5}$/.test(base) ? base.replace(/\.[A-Za-z0-9]{2,5}$/, `.${ext}`) : `${base}.${ext}`;
}

export async function uploadFile(user: SessionUser, input: { category: FileCategory; filename: string; bytes: Uint8Array }) {
  const rule = RULES[input.category];
  if (!rule) throw new BadRequestError("Unknown file category.");
  if (!hasAnyPermission(user, rule.upload)) throw new ForbiddenError("You cannot upload this kind of file.");
  if (input.bytes.byteLength === 0) throw new BadRequestError("The file is empty.");
  if (input.bytes.byteLength > MAX_UPLOAD_BYTES) throw new BadRequestError("Files must be 4 MB or smaller.");
  const kind = sniffFileKind(input.bytes);
  if (!kind || (rule.imagesOnly && kind === "pdf")) {
    throw new BadRequestError(rule.imagesOnly ? "Upload a PNG, JPEG or WebP image." : "Upload a PDF, PNG, JPEG or WebP file.");
  }

  await connectToDatabase();
  const filename = safeFilename(input.filename, kind);
  const contentType = CONTENT_TYPES[kind];
  const gridFsId = new Types.ObjectId();
  await new Promise<void>((resolve, reject) => {
    const stream = bucket().openUploadStreamWithId(gridFsId, filename, { metadata: { contentType, uploadedBy: user.id } });
    stream.once("error", reject);
    stream.once("finish", () => resolve());
    stream.end(Buffer.from(input.bytes));
  });
  const doc = await StoredFileModel.create({
    gridFsId,
    filename,
    contentType,
    size: input.bytes.byteLength,
    category: input.category,
    uploadedBy: user.id,
  });
  return toInfo(doc);
}

/**
 * Attaches uploaded files to the record they belong to. Each file must be in
 * the expected category and either unattached and uploaded by this user, or
 * already attached to this same record. Returns the file ObjectIds.
 */
export async function attachFiles(
  session: ClientSession | null,
  user: SessionUser,
  fileIds: readonly string[],
  category: FileCategory,
  entityId: Types.ObjectId | string,
  field = "attachments",
): Promise<Types.ObjectId[]> {
  const unique = [...new Set(fileIds.filter(Boolean))];
  if (unique.length === 0) return [];
  if (unique.some((id) => !Types.ObjectId.isValid(id))) throw new BadRequestError("A file reference is not valid.", { [field]: ["Upload the file again"] });
  const owner = new Types.ObjectId(String(entityId));
  const docs = await StoredFileModel.find({ _id: { $in: unique } }).session(session);
  if (docs.length !== unique.length) throw new BadRequestError("An uploaded file could not be found.", { [field]: ["Upload the file again"] });
  for (const doc of docs) {
    const mine = !doc.entityId && doc.uploadedBy.toString() === user.id;
    const alreadyHere = doc.entityId?.toString() === owner.toString();
    if (doc.category !== category || (!mine && !alreadyHere)) {
      throw new BadRequestError("An uploaded file cannot be used here.", { [field]: ["Upload the file again"] });
    }
  }
  await StoredFileModel.updateMany(
    { _id: { $in: unique }, entityId: { $exists: false } },
    { $set: { entityId: owner, attachedAt: new Date() } },
    { session: session ?? undefined },
  );
  return unique.map((id) => new Types.ObjectId(id));
}

/** File details for showing attachments on a record. */
export async function fileInfos(ids: readonly (Types.ObjectId | string | null | undefined)[]): Promise<StoredFileInfo[]> {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  if (unique.length === 0) return [];
  await connectToDatabase();
  const docs = await StoredFileModel.find({ _id: { $in: unique } }).select("filename contentType size").lean();
  const byId = new Map(docs.map((d) => [d._id.toString(), toInfo(d)]));
  return unique.map((id) => byId.get(id)).filter((d): d is StoredFileInfo => Boolean(d));
}

async function canRead(user: SessionUser, doc: { category: string; entityId?: Types.ObjectId | null; uploadedBy: Types.ObjectId }) {
  const rule = RULES[doc.category as FileCategory];
  if (!rule) return false;
  if (hasAnyPermission(user, rule.read)) return true;
  // The uploader can preview a file before the record is saved.
  if (!doc.entityId) return doc.uploadedBy.toString() === user.id && hasAnyPermission(user, rule.upload);
  if (rule.employeeOwned) {
    return Boolean(await EmployeeModel.exists({ _id: doc.entityId, user: new Types.ObjectId(user.id) }));
  }
  return false;
}

export async function readFile(user: SessionUser, id: string) {
  await connectToDatabase();
  if (!Types.ObjectId.isValid(id)) throw new NotFoundError("File");
  const doc = await StoredFileModel.findById(id).lean();
  if (!doc || !(await canRead(user, doc))) throw new NotFoundError("File");
  const chunks: Buffer[] = [];
  await new Promise<void>((resolve, reject) => {
    bucket()
      .openDownloadStream(doc.gridFsId)
      .on("data", (chunk: Buffer) => chunks.push(chunk))
      .once("error", reject)
      .once("end", () => resolve());
  });
  return { buffer: Buffer.concat(chunks), filename: doc.filename, contentType: doc.contentType };
}

export function hasFileReadAccess(user: SessionUser, category: FileCategory) {
  return RULES[category].read.some((p) => hasPermission(user, p));
}
