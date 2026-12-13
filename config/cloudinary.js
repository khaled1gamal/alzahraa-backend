const cloudinary = require("cloudinary").v2;

const stripSurroundingQuotes = (val) => {
  if (typeof val !== "string") return "";
  const trimmed = val.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
};

const ALLOWED_IMAGE_FORMATS = ["jpg", "png", "webp"];
const ALLOWED_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_FILE_SIZE_BYTES =
  Number(process.env.CLOUDINARY_MAX_FILE_SIZE_BYTES) || 5 * 1024 * 1024;
const MAX_FILES_PER_UPLOAD =
  Number(process.env.CLOUDINARY_MAX_FILES) || 10;
const BASE_UPLOAD_FOLDER = (
  stripSurroundingQuotes(process.env.CLOUDINARY_UPLOAD_FOLDER) || "alzahraa-store"
).replace(/^\/+|\/+$/g, "");

/**
 * Configures and validates Cloudinary credentials from environment variables.
 * Never logs or exposes API secrets.
 */
const getConfiguredCloudinary = () => {
  const cloudName = stripSurroundingQuotes(process.env.CLOUD_NAME);
  const apiKey = stripSurroundingQuotes(process.env.CLOUD_API_KEY);
  const apiSecret = stripSurroundingQuotes(process.env.CLOUD_API_SECRET);

  if (!cloudName || !apiKey || !apiSecret) {
    throw new Error("إعدادات Cloudinary غير مكتملة على الخادم");
  }

  cloudinary.config({
    cloud_name: cloudName,
    api_key: apiKey,
    api_secret: apiSecret,
    secure: true,
  });

  return {
    cloudinary,
    cloudName,
    apiKey,
    apiSecret,
  };
};

module.exports = {
  ALLOWED_IMAGE_FORMATS,
  ALLOWED_MIME_TYPES,
  MAX_FILE_SIZE_BYTES,
  MAX_FILES_PER_UPLOAD,
  BASE_UPLOAD_FOLDER,
  getConfiguredCloudinary,
};
