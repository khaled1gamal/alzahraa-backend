const express = require("express");
const router = express.Router();
const { requireAdmin } = require("../middleware/requireAdmin");
const { getConfiguredCloudinary } = require("../config/cloudinary");
const { getFirestoreRestContext } = require("../config/firebaseAdmin");

const MAX_DELETE_BATCH = 20;
const FIRESTORE_IN_CHUNK_SIZE = 10;

const queryMatchingOfferImageIds = async (projectId, accessToken, publicIds) => {
  const matched = new Set();
  const runQueryUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/(default)/documents:runQuery`;

  for (let i = 0; i < publicIds.length; i += FIRESTORE_IN_CHUNK_SIZE) {
    const chunk = publicIds.slice(i, i + FIRESTORE_IN_CHUNK_SIZE);
    const response = await fetch(runQueryUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId: "offers" }],
          where: {
            fieldFilter: {
              field: { fieldPath: "imagePublicId" },
              op: "IN",
              value: {
                arrayValue: {
                  values: chunk.map((id) => ({ stringValue: id })),
                },
              },
            },
          },
          select: {
            fields: [{ fieldPath: "imagePublicId" }],
          },
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`فشل الاستعلام عن العروض في Firestore (${response.status})`);
    }

    const rows = await response.json();
    if (!Array.isArray(rows)) continue;

    for (const row of rows) {
      const publicId = row?.document?.fields?.imagePublicId?.stringValue;
      if (typeof publicId === "string" && publicId.trim()) {
        matched.add(publicId.trim());
      }
    }
  }

  return matched;
};

const fetchProductImageIds = async (projectId, accessToken) => {
  const productImageIds = new Set();
  let pageToken = "";

  do {
    const params = new URLSearchParams({
      "mask.fieldPaths": "images",
      pageSize: "300",
    });
    if (pageToken) {
      params.set("pageToken", pageToken);
    }

    const listUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      projectId
    )}/databases/(default)/documents/products?${params.toString()}`;

    const response = await fetch(listUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (!response.ok) {
      throw new Error(`فشل الاستعلام عن المنتجات في Firestore (${response.status})`);
    }

    const data = await response.json();
    const documents = Array.isArray(data?.documents) ? data.documents : [];

    for (const docItem of documents) {
      const values = docItem?.fields?.images?.arrayValue?.values;
      if (!Array.isArray(values)) continue;

      for (const entry of values) {
        const strVal = entry?.stringValue;
        const mapVal = entry?.mapValue?.fields?.public_id?.stringValue;
        const candidate = typeof strVal === "string" ? strVal : mapVal;
        if (typeof candidate === "string" && candidate.trim()) {
          productImageIds.add(candidate.trim());
        }
      }
    }

    pageToken = typeof data?.nextPageToken === "string" ? data.nextPageToken : "";
  } while (pageToken);

  return productImageIds;
};

/**
 * Verifies that every requested Cloudinary public_id is actually linked
 * to an existing document in Firestore (`offers` or `products`) via REST API v1.
 */
const verifyPublicIdsExistInDatabase = async (publicIds) => {
  const { projectId, accessToken } = await getFirestoreRestContext();

  const matchedIds = await queryMatchingOfferImageIds(
    projectId,
    accessToken,
    publicIds
  );

  if (publicIds.every((id) => matchedIds.has(id))) {
    return true;
  }

  const productImageIds = await fetchProductImageIds(projectId, accessToken);
  for (const id of publicIds) {
    if (productImageIds.has(id)) {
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
