const { getAuth } = require("../config/firebaseAdmin");

/**
 * Express middleware ensuring the caller presents a valid, non-revoked Firebase ID Token
 * with custom claim `admin === true`.
 * Returns 401 for missing/invalid/expired/revoked tokens, and 403 for non-admin users.
 */
const requireAdmin = async (req, res, next) => {
  const authHeader = req.headers.authorization || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1] || !match[1].trim()) {
    return res.status(401).json({ error: "مطلوب تسجيل دخول الإدارة" });
  }

  let decodedToken;
  try {
    decodedToken = await getAuth().verifyIdToken(match[1].trim(), true);
  } catch (error) {
    if (error?.message?.includes("إعدادات Firebase Admin")) {
      console.error("خطأ في إعدادات Firebase Admin:", error.message);
      return res.status(500).json({ error: "خطأ في إعدادات المصادقة على الخادم" });
    }
    return res.status(401).json({ error: "رمز المصادقة غير صالح أو منتهي الصلاحية" });
  }

  if (decodedToken?.admin !== true) {
    return res.status(403).json({ error: "ليست لديك صلاحيات إدارية" });
  }

  req.adminUser = {
    uid: decodedToken.uid,
  };

  return next();
};

module.exports = {
  requireAdmin,
};
