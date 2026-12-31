import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import type { NextRequest } from "next/server"

export const ADMIN_COOKIE = "admin_auth"
export const ADMIN_SESSION_SECONDS = 60 * 60 * 24 * 7

// The credentials are part of the key, so changing the password ends every session.
function signingKey(): string | null {
  const { ADMIN_USERNAME, ADMIN_PASSWORD, ADMIN_SESSION_SECRET } = process.env
  if (!ADMIN_USERNAME || !ADMIN_PASSWORD) return null
  return JSON.stringify([ADMIN_SESSION_SECRET ?? "", ADMIN_USERNAME, ADMIN_PASSWORD])
}

function sign(payload: string, key: string): string {
  return createHmac("sha256", key).update(payload).digest("base64url")
}

export function safeEqual(a: string, b: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest()
  return timingSafeEqual(digest(a), digest(b))
}

export function createAdminToken(now = Date.now()): string {
  const key = signingKey()
  if (!key) throw new Error("ADMIN_USERNAME/ADMIN_PASSWORD are not set")
  const expires = Math.floor(now / 1000) + ADMIN_SESSION_SECONDS
  const payload = `${expires}.${randomBytes(16).toString("base64url")}`
  return `${payload}.${sign(payload, key)}`
}

export function verifyAdminToken(token: string | undefined, now = Date.now()): boolean {
  const key = signingKey()
  if (!key || !token) return false
  const parts = token.split(".")
  if (parts.length !== 3) return false
  const [expires, nonce, signature] = parts
  if (!safeEqual(signature, sign(`${expires}.${nonce}`, key))) return false
  return Number(expires) > now / 1000
}

export function isAdminRequest(request: NextRequest): boolean {
  return verifyAdminToken(request.cookies.get(ADMIN_COOKIE)?.value)
}
