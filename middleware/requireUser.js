const { getAuth } = require("../config/firebaseAdmin");

const CLIENT_TOKEN_ERROR_CODES = new Set([
  "auth/id-token-expired",
  "auth/id-token-revoked",
  "auth/invalid-id-token",
  "auth/argument-error",
  "auth/user-disabled",
  "auth/user-not-found",
]);

/**
 * Requires a Firebase ID token for customer-facing write endpoints. Anonymous
 * Firebase sessions are intentionally allowed, since checkout supports guests.
 */
const requireUser = async (req, res, next) => {
  const authHeader = req.headers.authorization || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);

  if (!match || !match[1] || !match[1].trim()) {
    return res.status(401).json({ error: "مطلوب تسجيل الدخول لإتمام الطلب" });
  }

  try {
    const decodedToken = await getAuth().verifyIdToken(match[1].trim(), true);
    req.user = { uid: decodedToken.uid };
    return next();
  } catch (error) {
    const code = error?.code || "";
    if (
      code === "SERVER_CONFIG_ERROR" ||
      code.startsWith("app/") ||
      !CLIENT_TOKEN_ERROR_CODES.has(code)
    ) {
      return res.status(500).json({ error: "خطأ في إعدادات المصادقة على الخادم" });
    }
    return res.status(401).json({ error: "رمز المصادقة غير صالح أو منتهي الصلاحية" });
  }
};

module.exports = { requireUser };
