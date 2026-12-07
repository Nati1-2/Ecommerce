import { NextRequest, NextResponse } from "next/server";
import { safeFindUserById, safeUpdateUser } from "@/lib/mongodb";
import { getUserFromToken } from "@/lib/authHelper";

export async function GET(req: NextRequest) {
  try {
    const decoded = await getUserFromToken(req);
    if (!decoded) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const user = await safeFindUserById(decoded.id);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      wishlist: user.wishlist || [],
    });
  } catch (error) {
    console.error("[Wishlist GET] Error:", error);
    return NextResponse.json({ error: "Failed to fetch wishlist" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const decoded = await getUserFromToken(req);
    if (!decoded) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const user = await safeFindUserById(decoded.id);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }
    const { id, name, price, originalPrice, image, category, rating, inStock } = body as Record<string, unknown>;

    const numericPrice = Number(price);
    if (typeof id !== "string" || !id.trim() || typeof name !== "string" || !name.trim() || !Number.isFinite(numericPrice) || numericPrice < 0) {
      return NextResponse.json({ error: "Valid product id, name, and non-negative price are required" }, { status: 400 });
    }

    const cleanId = id.trim().slice(0, 128);
    const existingWishlist = user.wishlist || [];
    if (existingWishlist.some((item: Record<string, unknown>) => item.id === cleanId)) {
      return NextResponse.json({ success: true, wishlist: existingWishlist });
    }

    const newItem = {
      id: cleanId,
      name: name.trim().slice(0, 200),
      price: numericPrice,
      originalPrice: typeof originalPrice === "number" && Number.isFinite(originalPrice) ? originalPrice : undefined,
      image: typeof image === "string" && image.trim() ? image.trim().slice(0, 500) : "/iphone17.png",
      category: typeof category === "string" && category.trim() ? category.trim().slice(0, 100) : "General",
      rating: typeof rating === "number" && Number.isFinite(rating) ? Math.min(Math.max(rating, 0), 5) : 4.8,
      inStock: inStock !== undefined ? Boolean(inStock) : true,
    };

    const updatedWishlist = [...existingWishlist, newItem];
    await safeUpdateUser(user.id, { wishlist: updatedWishlist });

    return NextResponse.json({
      success: true,
      item: newItem,
      wishlist: updatedWishlist,
    }, { status: 201 });
  } catch (error) {
    console.error("[Wishlist POST] Error:", error);
    return NextResponse.json({ error: "Failed to add to wishlist" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const decoded = await getUserFromToken(req);
    if (!decoded) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const productId = searchParams.get("id");

    const user = await safeFindUserById(decoded.id);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    let updatedWishlist = [];
    if (productId === "clear-all") {
      updatedWishlist = [];
    } else {
      updatedWishlist = (user.wishlist || []).filter((item: Record<string, unknown>) => item.id !== productId);
    }

    await safeUpdateUser(user.id, { wishlist: updatedWishlist });

    return NextResponse.json({
      success: true,
      wishlist: updatedWishlist,
    });
  } catch (error) {
    console.error("[Wishlist DELETE] Error:", error);
    return NextResponse.json({ error: "Failed to remove from wishlist" }, { status: 500 });
  }
}
