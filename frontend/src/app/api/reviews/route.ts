import { NextRequest, NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { getUserFromToken } from "@/lib/authHelper";

export async function GET(req: NextRequest) {
  try {
    const decoded = await getUserFromToken(req);
    if (!decoded) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const requestedUserId = searchParams.get("userId")?.trim();
    if (requestedUserId && requestedUserId !== decoded.id && decoded.role !== "ADMIN") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const userId = requestedUserId || decoded.id;

    await connectDB();
    const { Review } = await import("@/models/Review");

    const reviews = await Review.find({ customerId: userId }).sort({ createdAt: -1 }).limit(100);

    return NextResponse.json({
      success: true,
      reviews: reviews.map((r) => ({
        id: r._id.toString(),
        productId: r.productId,
        productName: r.productName || "Product Review",
        productImage: r.productImage || "https://images.unsplash.com/photo-1542496658-e33a6d0d50f6?auto=format&fit=crop&w=400&q=80",
        rating: r.rating,
        comment: r.comment,
        createdAt: r.createdAt,
        reply: r.reply || "",
        status: r.status || "Published",
      })),
    });
  } catch (error) {
    console.error("[Reviews GET] Error:", error);
    return NextResponse.json({ error: "Failed to fetch reviews" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const decoded = await getUserFromToken(req);
    if (!decoded) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }

    const { productId, productName, productImage, rating, comment } = body as {
      productId?: unknown;
      productName?: unknown;
      productImage?: unknown;
      rating?: unknown;
      comment?: unknown;
    };

    const numericRating = Number(rating);
    if (!Number.isInteger(numericRating) || numericRating < 1 || numericRating > 5) {
      return NextResponse.json({ error: "Rating must be an integer between 1 and 5" }, { status: 400 });
    }

    if (typeof comment !== "string" || comment.trim().length < 2 || comment.trim().length > 2000) {
      return NextResponse.json({ error: "Comment must be between 2 and 2000 characters" }, { status: 400 });
    }

    await connectDB();
    const { Review } = await import("@/models/Review");

    const newReview = await Review.create({
      customerId: decoded.id,
      customerName: decoded.email.split("@")[0],
      productId: typeof productId === "string" && productId.trim() ? productId.trim().slice(0, 128) : "prod-generic",
      productName: typeof productName === "string" && productName.trim() ? productName.trim().slice(0, 200) : "Product",
      productImage: typeof productImage === "string" ? productImage.trim().slice(0, 500) : "",
      rating: numericRating,
      comment: comment.trim(),
      status: "Published",
    });

    return NextResponse.json({
      success: true,
      review: newReview,
    }, { status: 201 });
  } catch (error) {
    console.error("[Reviews POST] Error:", error);
    return NextResponse.json({ error: "Failed to submit review" }, { status: 500 });
  }
}
