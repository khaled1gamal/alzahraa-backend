const express = require("express");
const router = express.Router();
const { requireAdmin } = require("../middleware/requireAdmin");
const {
  ALLOWED_IMAGE_FORMATS,
  ALLOWED_MIME_TYPES,
  MAX_FILE_SIZE_BYTES,
  MAX_FILES_PER_UPLOAD,
  BASE_UPLOAD_FOLDER,
  getConfiguredCloudinary,
} = require("../config/cloudinary");

const ALLOWED_SCOPES = new Set(["products", "offers"]);

/**
 * Generates short-lived signed Cloudinary upload parameters for authenticated admins.
 * Enforces image-only formats (JPG/PNG/WebP), max file size, max file count, and folder isolation.
 */
router.post("/sign-upload", requireAdmin, (req, res) => {
  try {
    const { cloudinary, cloudName, apiKey, apiSecret } = getConfiguredCloudinary();
    const { scope = "products", files } = req.body || {};

    if (!ALLOWED_SCOPES.has(scope)) {
      return res.status(400).json({ error: "نطاق الرفع غير صالح" });
    }

    const maxFilesForScope = scope === "offers" ? 1 : MAX_FILES_PER_UPLOAD;

    if (files !== undefined) {
      if (!Array.isArray(files) || files.length === 0) {
        return res.status(400).json({ error: "يجب تحديد ملف واحد على الأقل للرفع" });
      }

      if (files.length > maxFilesForScope) {
        return res.status(400).json({
          error: `الحد الأقصى لعدد الملفات المسموح به هو ${maxFilesForScope}`,
        });
      }

      for (const fileMeta of files) {
        const mimeType = typeof fileMeta?.type === "string" ? fileMeta.type.toLowerCase() : "";
        const size = Number(fileMeta?.size);

        if (!ALLOWED_MIME_TYPES.includes(mimeType)) {
          return res.status(400).json({
            error: "يُسمح برفع صور JPG و PNG و WebP فقط",
          });
        }

        if (!Number.isFinite(size) || size <= 0 || size > MAX_FILE_SIZE_BYTES) {
          return res.status(400).json({
            error: "حجم الصورة يتجاوز الحد الأقصى المسموح به (5 ميجابايت)",
          });
        }
      }
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const folder = `${BASE_UPLOAD_FOLDER}/${scope}`;
    const allowedFormats = ALLOWED_IMAGE_FORMATS.join(",");
    const uploadPreset = process.env.CLOUDINARY_UPLOAD_PRESET?.trim() || "";

    const paramsToSign = {
      timestamp,
      folder,
      allowed_formats: allowedFormats,
    };

    if (uploadPreset) {
      paramsToSign.upload_preset = uploadPreset;
    }

    const signature = cloudinary.utils.api_sign_request(paramsToSign, apiSecret);

    return res.json({
      cloudName,
      apiKey,
      timestamp,
      signature,
      folder,
      allowedFormats,
      uploadPreset: uploadPreset || null,
      maxFileSizeBytes: MAX_FILE_SIZE_BYTES,
      maxFiles: maxFilesForScope,
    });
  } catch (error) {
    console.error("تعذر إنشاء توقيع الرفع:", error?.message || "Unknown error");
    return res.status(500).json({ error: "حدث خطأ أثناء تجهيز الرفع الآمن" });
  }
});

module.exports = router;
