import { NextRequest, NextResponse } from "next/server";
import { safeFindUserById, safeUpdateUser } from "@/lib/mongodb";
import { getUserFromToken } from "@/lib/authHelper";

function sanitizeString(val: unknown, maxLen = 200): string {
  return typeof val === "string" ? val.trim().slice(0, maxLen) : "";
}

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
      addresses: user.addresses || [],
    });
  } catch (error) {
    console.error("[Addresses GET] Error:", error);
    return NextResponse.json({ error: "Failed to fetch addresses" }, { status: 500 });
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
    const { firstName, lastName, street, city, state, postalCode, country, phone, isDefault } = body as Record<string, unknown>;

    const cleanStreet = sanitizeString(street, 200);
    const cleanCity = sanitizeString(city, 100);
    const cleanPostalCode = sanitizeString(postalCode, 30);
    if (!cleanStreet || !cleanCity || !cleanPostalCode) {
      return NextResponse.json({ error: "Street, city, and postalCode are required" }, { status: 400 });
    }

    const newAddress = {
      id: `addr_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`,
      firstName: sanitizeString(firstName, 100),
      lastName: sanitizeString(lastName, 100),
      street: cleanStreet,
      city: cleanCity,
      state: sanitizeString(state, 100),
      postalCode: cleanPostalCode,
      country: sanitizeString(country, 60) || "US",
      phone: sanitizeString(phone, 30),
      isDefault: Boolean(isDefault || (user.addresses || []).length === 0),
    };

    let existingAddresses = user.addresses || [];

    if (newAddress.isDefault) {
      existingAddresses = existingAddresses.map((a: any) => ({ ...a, isDefault: false }));
    }

    const updatedAddresses = [...existingAddresses, newAddress];
    await safeUpdateUser(user.id, { addresses: updatedAddresses });

    return NextResponse.json({
      success: true,
      address: newAddress,
      addresses: updatedAddresses,
    }, { status: 201 });
  } catch (error) {
    console.error("[Addresses POST] Error:", error);
    return NextResponse.json({ error: "Failed to create address" }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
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
    const { id, firstName, lastName, street, city, state, postalCode, country, phone, isDefault } = body as Record<string, unknown>;

    if (typeof id !== "string" || !id.trim()) {
      return NextResponse.json({ error: "Address ID required" }, { status: 400 });
    }

    let existingAddresses = user.addresses || [];

    if (isDefault === true) {
      existingAddresses = existingAddresses.map((a: Record<string, unknown>) => ({ ...a, isDefault: false }));
    }

    const updatedAddresses = existingAddresses.map((addr: Record<string, unknown>) => {
      if (addr.id === id) {
        return {
          ...addr,
          firstName: firstName !== undefined ? sanitizeString(firstName, 100) : addr.firstName,
          lastName: lastName !== undefined ? sanitizeString(lastName, 100) : addr.lastName,
          street: street !== undefined ? sanitizeString(street, 200) : addr.street,
          city: city !== undefined ? sanitizeString(city, 100) : addr.city,
          state: state !== undefined ? sanitizeString(state, 100) : addr.state,
          postalCode: postalCode !== undefined ? sanitizeString(postalCode, 30) : addr.postalCode,
          country: country !== undefined ? sanitizeString(country, 60) : addr.country,
          phone: phone !== undefined ? sanitizeString(phone, 30) : addr.phone,
          isDefault: isDefault !== undefined ? Boolean(isDefault) : addr.isDefault,
        };
      }
      return addr;
    });

    await safeUpdateUser(user.id, { addresses: updatedAddresses });

    return NextResponse.json({
      success: true,
      addresses: updatedAddresses,
    });
  } catch (error) {
    console.error("[Addresses PUT] Error:", error);
    return NextResponse.json({ error: "Failed to update address" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const decoded = await getUserFromToken(req);
    if (!decoded) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const addressId = searchParams.get("id");

    if (!addressId) {
      return NextResponse.json({ error: "Address ID required" }, { status: 400 });
    }

    const user = await safeFindUserById(decoded.id);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const updatedAddresses = (user.addresses || []).filter((a: any) => a.id !== addressId);
    await safeUpdateUser(user.id, { addresses: updatedAddresses });

    return NextResponse.json({
      success: true,
      addresses: updatedAddresses,
    });
  } catch (error) {
    console.error("[Addresses DELETE] Error:", error);
    return NextResponse.json({ error: "Failed to delete address" }, { status: 500 });
  }
}
