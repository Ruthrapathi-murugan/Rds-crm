import { Schema } from "mongoose";
import { FILE_CATEGORIES } from "@/lib/constants";
import { objectIdRef, trimmedString } from "./_shared";
import { defineModel, type LeanDoc } from "./model";

/**
 * Metadata for an uploaded file. The bytes live in the MongoDB GridFS
 * bucket "uploads" (`gridFsId`). A file is uploaded first (unattached) and
 * then attached to its record (`entityId`) when that record is saved; only
 * the uploader may attach it.
 */
const storedFileSchema = new Schema(
  {
    gridFsId: { type: Schema.Types.ObjectId, required: true },
    filename: trimmedString(200, true),
    contentType: { type: String, required: true, maxlength: 100 },
    size: { type: Number, required: true, min: 1 },
    category: { type: String, enum: FILE_CATEGORIES, required: true },
    entityId: { type: Schema.Types.ObjectId },
    attachedAt: { type: Date },
    uploadedBy: objectIdRef("User", true),
  },
  { timestamps: true },
);

storedFileSchema.index({ category: 1, entityId: 1 });
storedFileSchema.index({ uploadedBy: 1, createdAt: -1 });

export type StoredFileDoc = LeanDoc<typeof storedFileSchema>;
export const StoredFileModel = defineModel("StoredFile", storedFileSchema);
