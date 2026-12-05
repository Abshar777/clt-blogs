import { randomUUID } from "crypto"
import { PutObjectCommand } from "@aws-sdk/client-s3"
import r2, { R2_BUCKET, R2_PUBLIC_BASE_URL, isR2Configured } from "@/lib/r2"

/**
 * Quill stores pasted, dropped and (by default) toolbar images as base64
 * `data:` URIs inside the post HTML. One screenshot is ~200KB of text, so a
 * handful of them made two posts over 1MB each, pushed GET /api/blogs past
 * Next.js's 2MB data-cache limit, and froze clt-academy.com on an old copy of
 * every post (Dec 2026).
 *
 * Every save runs content through here: each inline image is uploaded to R2
 * and its src replaced by the public URL, so stored content never carries
 * image bytes whatever the editor does.
 */

const DATA_URI_SRC =
  /(<img\b[^>]*?\bsrc\s*=\s*)(["'])data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=\s]+)\2/gi

const EXT: Record<string, string> = { png: "png", jpg: "jpg", jpeg: "jpg", webp: "webp", gif: "gif" }

/** Post HTML (text only, images on R2) larger than this is refused on save. */
export const MAX_CONTENT_BYTES = 750 * 1024

export class ContentError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

export function hasInlineImages(html: string): boolean {
  DATA_URI_SRC.lastIndex = 0
  return DATA_URI_SRC.test(html)
}

export async function uploadInlineImages(html: string): Promise<string> {
  if (!html || !hasInlineImages(html)) return html

  if (!isR2Configured()) {
    throw new ContentError(
      "Images pasted into the content cannot be saved: image storage is not configured.",
      500,
    )
  }

  // Same image pasted twice → one upload.
  const uploaded = new Map<string, string>()
  const matches = [...html.matchAll(DATA_URI_SRC)]

  for (const m of matches) {
    const subtype = m[3].toLowerCase()
    const b64 = m[4].replace(/\s+/g, "")
    if (uploaded.has(b64)) continue

    const body = Buffer.from(b64, "base64")
    const ext = EXT[subtype] || "png"
    const key = `blog/inline/${randomUUID()}.${ext}`
    await r2.send(
      new PutObjectCommand({
        Bucket: R2_BUCKET,
        Key: key,
        Body: body,
        ContentType: `image/${ext === "jpg" ? "jpeg" : ext}`,
      }),
    )
    uploaded.set(b64, `${R2_PUBLIC_BASE_URL}/${key}`)
  }

  DATA_URI_SRC.lastIndex = 0
  return html.replace(DATA_URI_SRC, (_all, prefix, quote, _sub, data) => {
    const url = uploaded.get(String(data).replace(/\s+/g, ""))
    return `${prefix}${quote}${url}${quote}`
  })
}

/** Upload inline images, then enforce the size cap on what is left. */
export async function prepareContent(html: string): Promise<string> {
  const out = await uploadInlineImages(html)
  const bytes = Buffer.byteLength(out, "utf8")
  if (bytes > MAX_CONTENT_BYTES) {
    throw new ContentError(
      `Content is too large (${Math.round(bytes / 1024)}KB, limit ${Math.round(
        MAX_CONTENT_BYTES / 1024,
      )}KB). Remove embedded media or split the post.`,
      413,
    )
  }
  return out
}
