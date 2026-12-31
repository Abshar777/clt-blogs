import { isAdminRequest } from "@/lib/adminSession"
import { connectDB } from "@/lib/mongodb"
import { Author } from "@/lib/models/Author"
import { Blog } from "@/lib/models/Blog"
import { serializeBlog } from "@/lib/serializers/blog"
import { uniqueSlug } from "@/lib/slug"
import { normalizeBlogContent } from "@/lib/normalizeContent"
import { ContentError, prepareContent } from "@/lib/inlineImages"
import { type NextRequest, NextResponse } from "next/server"

/** Whole minutes at 225 wpm, for records saved before readTime was required. */
function estimateReadTime(html: string): number {
  const words = html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length
  return Math.max(1, Math.ceil(words / 225))
}

/**
 * GET /api/blogs
 *   ?category=x  only posts tagged x
 *   ?slug=x      only the post with that slug (full content)
 *   ?summary=1   every field except `content` — what listing pages need.
 *                Keeps the response small enough for the site to cache; the
 *                full list grows with every post and once passed Next's 2MB
 *                data-cache limit, which froze the site on stale data.
 */
export async function GET(request: NextRequest) {
  try {
    const query = request.nextUrl.searchParams
    const category = query.get("category")
    const slug = query.get("slug")
    const summary = query.get("summary") === "1"
    await connectDB()

    const filter: Record<string, unknown> = {}
    if (category) filter.tags = { $in: [category] }
    if (slug) filter.slug = slug

    const blogs = await Blog.find(filter)
      .populate("authorId", "name profession link createdAt updatedAt")
      .populate("reviewerId", "name profession link createdAt updatedAt")
      .sort({ createdAt: -1 })

    if (!summary) return NextResponse.json(blogs.map(serializeBlog))

    return NextResponse.json(
      blogs.map((b) => {
        const { content, ...rest } = serializeBlog(b)
        return { ...rest, readTime: rest.readTime || estimateReadTime(content || "") }
      }),
    )
  } catch (error) {
    console.error("GET /api/blogs error:", error)
    return NextResponse.json({ error: "Failed to fetch blogs" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    console.log("Request received")
    const isAdmin = isAdminRequest(request)
    if (!isAdmin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
    console.log("Admin authorized")
    await connectDB()
    console.log("Connected to MongoDB")
    const data = await request.json()
    const selectedAuthor =
      data.authorId && typeof data.authorId === "string"
        ? await Author.findById(data.authorId).select("name")
        : null

    const blog = await Blog.create({
      ...data,
      content: await prepareContent(normalizeBlogContent(data.content || "")),
      slug: await uniqueSlug(data.slug || data.title),
      category: data.category || null,
      seo: data.seo || {},
      tags: data.tags || [],
      // Anything other than an explicit "guide" is an ordinary post.
      type: data.type === "guide" ? "guide" : "post",
      author: selectedAuthor?.name || data.author || "Admin",
      authorId: data.authorId || null,
      reviewerId: data.reviewerId || null,
      relatedCourses: Array.isArray(data.relatedCourses) ? data.relatedCourses : [],
      relatedPosts: Array.isArray(data.relatedPosts) ? data.relatedPosts : [],
    })

    const populatedBlog = await Blog.findById(blog._id)
      .populate("authorId", "name profession link createdAt updatedAt")
      .populate("reviewerId", "name profession link createdAt updatedAt")

    return NextResponse.json(serializeBlog(populatedBlog || blog), { status: 201 })
  } catch (error) {
    if (error instanceof ContentError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    console.error("POST /api/blogs error:", error)
    return NextResponse.json({ error: "Failed to create blog" }, { status: 500 })
  }
}
