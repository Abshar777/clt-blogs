import { isAdminRequest } from "@/lib/adminSession"
import { type NextRequest, NextResponse } from "next/server"

export async function GET(request: NextRequest) {
  try {
    const isAdmin = isAdminRequest(request)

    if (isAdmin) {
      return NextResponse.json({ authenticated: true }, { status: 200 })
    }

    return NextResponse.json({ authenticated: false }, { status: 401 })
  } catch (error) {
    return NextResponse.json({ authenticated: false }, { status: 401 })
  }
}
