/**
 * One-off: move base64 images embedded in Blog.content to R2 and rewrite
 * their src to the public URL. New saves do this automatically
 * (lib/inlineImages.ts); this cleans up posts saved before that existed.
 *
 * Usage:
 *   node scripts/migrate-inline-images-to-r2.mjs          # dry run
 *   node scripts/migrate-inline-images-to-r2.mjs --apply  # upload + update DB
 *
 * Same env as migrate-media-to-r2.mjs. Writes the original content of every
 * changed post to backups/inline-images-<timestamp>.json before updating.
 * updatedAt is left alone: the text did not change, only where images live.
 */
import { randomUUID } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import mongoose from "mongoose"
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3"

// --- minimal .env loader (avoids adding a dependency) ---
try {
  const envPath = path.resolve(process.cwd(), ".env")
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^\s*([\w.]+)\s*=\s*(.*)\s*$/)
    if (m && !(m[1] in process.env)) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "")
    }
  }
} catch {
  // no .env file — rely on the ambient environment
}

const APPLY = process.argv.includes("--apply")

const {
  MONGO_URI,
  R2_ACCOUNT_ID,
  R2_ACCESS_KEY_ID,
  R2_SECRET_ACCESS_KEY,
  R2_BUCKET,
} = process.env
const R2_PUBLIC_BASE_URL = (process.env.R2_PUBLIC_BASE_URL || "").replace(/\/$/, "")

for (const [k, v] of Object.entries({
  MONGO_URI,
  R2_ACCOUNT_ID,
  R2_ACCESS_KEY_ID,
  R2_SECRET_ACCESS_KEY,
  R2_BUCKET,
  R2_PUBLIC_BASE_URL,
})) {
  if (!v) {
    console.error(`Missing required env var: ${k}`)
    process.exit(1)
  }
}


const r2 = new S3Client({
  region: "auto",
  endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
})

const DATA_URI_SRC =
  /(<img\b[^>]*?\bsrc\s*=\s*)(["'])data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=\s]+)\2/gi
const EXT = { png: "png", jpg: "jpg", jpeg: "jpg", webp: "webp", gif: "gif" }

async function main() {
  await mongoose.connect(MONGO_URI, { authSource: "admin" })
  console.log(`Connected to MongoDB (${APPLY ? "APPLY" : "DRY RUN"} mode)\n`)
  const blogs = mongoose.connection.db.collection("blogs")

  const docs = await blogs
    .find({ content: { $regex: "src=[\"']data:image/" } }, { projection: { title: 1, content: 1 } })
    .toArray()
  console.log(`${docs.length} post(s) with inline images\n`)

  const backup = []
  for (const doc of docs) {
    const matches = [...doc.content.matchAll(DATA_URI_SRC)]
    const before = Buffer.byteLength(doc.content)
    console.log(`- ${doc.title} (${matches.length} image(s), ${Math.round(before / 1024)}KB)`)
    if (!APPLY) continue

    const uploaded = new Map()
    for (const m of matches) {
      const b64 = m[4].replace(/\s+/g, "")
      if (uploaded.has(b64)) continue
      const ext = EXT[m[3].toLowerCase()] || "png"
      const key = `blog/inline/${randomUUID()}.${ext}`
      await r2.send(
        new PutObjectCommand({
          Bucket: R2_BUCKET,
          Key: key,
          Body: Buffer.from(b64, "base64"),
          ContentType: `image/${ext === "jpg" ? "jpeg" : ext}`,
        }),
      )
      uploaded.set(b64, `${R2_PUBLIC_BASE_URL}/${key}`)
    }

    const content = doc.content.replace(DATA_URI_SRC, (_a, prefix, q, _s, data) => {
      return `${prefix}${q}${uploaded.get(String(data).replace(/\s+/g, ""))}${q}`
    })

    if (/src=["']data:image\//.test(content)) throw new Error("Inline image left after rewrite; nothing written")
    // R2 public URL must actually serve before the record points at it.
    const check = await fetch(uploaded.values().next().value, { method: "HEAD" })
    if (!check.ok) throw new Error(`Uploaded image not reachable (${check.status}); nothing written`)

    backup.push({ _id: String(doc._id), title: doc.title, content: doc.content })
    mkdirSync("backups", { recursive: true })
    writeFileSync(BACKUP_FILE, JSON.stringify(backup))

    await blogs.updateOne({ _id: doc._id }, { $set: { content } })
    console.log(`    -> ${Math.round(Buffer.byteLength(content) / 1024)}KB, ${uploaded.size} uploaded`)
  }

  if (APPLY && backup.length) console.log(`\nBackup: ${BACKUP_FILE}`)
  await mongoose.disconnect()
}

const BACKUP_FILE = path.join(
  "backups",
  `inline-images-${new Date().toISOString().replace(/[:.]/g, "-")}.json`,
)

main().catch(async (err) => {
  console.error(err)
  await mongoose.disconnect()
  process.exit(1)
})
