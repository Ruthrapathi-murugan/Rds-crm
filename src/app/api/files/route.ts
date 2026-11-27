import { apiRoute } from "@/lib/api/handler";
import { FILE_CATEGORIES, type FileCategory } from "@/lib/constants";
import { BadRequestError } from "@/lib/errors";
import { MAX_UPLOAD_BYTES, uploadFile } from "@/services/file.service";

/** Multipart upload: fields `file` and `category`. Returns the stored file's id and details. */
export const POST = apiRoute({}, async ({ req, user }) => {
  const length = Number(req.headers.get("content-length") ?? 0);
  if (length > MAX_UPLOAD_BYTES + 64 * 1024) throw new BadRequestError("Files must be 4 MB or smaller.");
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw new BadRequestError("Send the file as multipart form data.");
  }
  const file = form.get("file");
  const category = form.get("category");
  if (!(file instanceof File)) throw new BadRequestError("Choose a file to upload.");
  if (typeof category !== "string" || !(FILE_CATEGORIES as readonly string[]).includes(category)) {
    throw new BadRequestError("Unknown file category.");
  }
  return uploadFile(user, {
    category: category as FileCategory,
    filename: file.name,
    bytes: new Uint8Array(await file.arrayBuffer()),
  });
});
