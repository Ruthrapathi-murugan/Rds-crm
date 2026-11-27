import { apiRoute } from "@/lib/api/handler";
import { readFile } from "@/services/file.service";

/** Downloads a stored file. `?inline=1` displays images/PDFs in the browser. */
export const GET = apiRoute({}, async ({ req, user, params }) => {
  const file = await readFile(user, params.id);
  const inline = req.nextUrl.searchParams.get("inline") === "1";
  const headers: Record<string, string> = {
    // The type was detected from the file's bytes at upload (PDF/PNG/JPEG/WebP only).
    "Content-Type": file.contentType,
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${file.filename.replace(/"/g, "")}"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  };
  // Images can never run script; PDFs are left without CSP so the browser's PDF viewer works.
  if (file.contentType.startsWith("image/")) headers["Content-Security-Policy"] = "default-src 'none'; img-src 'self'; sandbox";
  return new Response(new Uint8Array(file.buffer), { headers });
});
