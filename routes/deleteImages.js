const express = require("express");
const router = express.Router();
const { requireAdmin } = require("../middleware/requireAdmin");
const { getConfiguredCloudinary } = require("../config/cloudinary");
const { getFirestore } = require("../config/firebaseAdmin");

const MAX_DELETE_BATCH = 20;

/**
 * Verifies that every requested Cloudinary public_id is actually linked
 * to an existing document in Firestore (`offers` or `products`).
 */
const verifyPublicIdsExistInDatabase = async (publicIds) => {
  const db = getFirestore();
  const matchedIds = new Set();

  // 1. Check offers collection (`imagePublicId` field)
  const offersSnapshot = await db
    .collection("offers")
    .where("imagePublicId", "in", publicIds)
    .select("imagePublicId")
    .get();

  offersSnapshot.forEach((docSnap) => {
    const publicId = docSnap.get("imagePublicId");
    if (typeof publicId === "string" && publicId.trim()) {
      matchedIds.add(publicId.trim());
    }
  });

  if (matchedIds.size === publicIds.length) {
    return true;
  }

  // 2. Check products collection (`images` array of `{ public_id, url }`)
  const productsSnapshot = await db.collection("products").select("images").get();
  const productImageIds = new Set();

  productsSnapshot.forEach((docSnap) => {
    const images = docSnap.get("images");
    if (!Array.isArray(images)) return;

    for (const img of images) {
      if (typeof img === "string" && img.trim()) {
        productImageIds.add(img.trim());
      } else if (typeof img?.public_id === "string" && img.public_id.trim()) {
        productImageIds.add(img.public_id.trim());
      }
    }
  });

  for (const id of publicIds) {
    if (!matchedIds.has(id) && productImageIds.has(id)) {
      matchedIds.add(id);
    }
  }

  return publicIds.every((id) => matchedIds.has(id));
};

// ✅ مسار API محمي لحذف صور مرتبطة بمنتج أو عرض فعلي في قاعدة البيانات
router.post("/delete-images", requireAdmin, async (req, res) => {
  try {
    const { cloudinary } = getConfiguredCloudinary();
    const { publicIds } = req.body || {};

    if (!Array.isArray(publicIds) || publicIds.length === 0) {
      return res.status(400).json({ error: "يجب إرسال قائمة صالحة لمعرفات الصور" });
    }

    const sanitizedIds = [
      ...new Set(
        publicIds
          .filter((id) => typeof id === "string")
          .map((id) => id.trim())
          .filter(Boolean)
      ),
    ];

    if (sanitizedIds.length === 0 || sanitizedIds.length > MAX_DELETE_BATCH) {
      return res.status(400).json({
        error: `عدد الصور المطلوب حذفها يجب أن يكون بين 1 و ${MAX_DELETE_BATCH}`,
      });
    }

    const allOwnedByRecords = await verifyPublicIdsExistInDatabase(sanitizedIds);
    if (!allOwnedByRecords) {
      return res.status(403).json({
        error: "لا يمكن حذف صور غير مرتبطة بأي منتج أو عرض مسجل في قاعدة البيانات",
      });
    }

    await Promise.all(
      sanitizedIds.map((id) =>
        cloudinary.uploader.destroy(id, { resource_type: "image" })
      )
    );

    return res.json({ message: "تم حذف جميع الصور بنجاح" });
  } catch (error) {
    console.error("خطأ أثناء حذف الصور:", error?.message || "Unknown error");
    return res.status(500).json({ error: "حدث خطأ أثناء حذف الصور" });
  }
});

module.exports = router;
