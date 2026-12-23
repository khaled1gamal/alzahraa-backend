const { getAuth } = require("../config/firebaseAdmin");

const CLIENT_TOKEN_ERROR_CODES = new Set([
  "auth/id-token-expired",
  "auth/id-token-revoked",
  "auth/invalid-id-token",
  "auth/argument-error",
  "auth/user-disabled",
  "auth/user-not-found",
]);

const requireOwner = async (req, res, next) => {
  const authHeader = req.headers.authorization || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1] || !match[1].trim()) {
    return res.status(401).json({ error: "مطلوب تسجيل دخول المالك الرئيسي" });
  }

  let decodedToken;
  try {
    decodedToken = await getAuth().verifyIdToken(match[1].trim(), true);
  } catch (error) {
    const code = error?.code || "";
    console.error("فشل التحقق من توكن المالك:", code || "unknown-code");

    if (
      code === "SERVER_CONFIG_ERROR" ||
      code.startsWith("app/") ||
      !CLIENT_TOKEN_ERROR_CODES.has(code)
    ) {
      return res.status(500).json({ error: "خطأ في إعدادات المصادقة على الخادم" });
    }

    return res.status(401).json({ error: "رمز المصادقة غير صالح أو منتهي الصلاحية" });
  }

  if (decodedToken?.owner !== true) {
    return res.status(403).json({ error: "ليست لديك صلاحية المالك الرئيسي" });
  }

  req.user = { uid: decodedToken.uid };
  return next();
};

module.exports = { requireOwner };
