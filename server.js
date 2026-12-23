require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const deleteImagesRoute = require("./routes/deleteImages");
const cloudinaryUploadRoute = require("./routes/cloudinaryUpload");
const ordersRoute = require("./routes/orders");
const adminUsersRoute = require("./routes/adminUsers");

const app = express();
const PORT = process.env.PORT || 5001;

// Required behind Vercel/reverse proxies so express-rate-limit identifies client IPs safely
app.set("trust proxy", 1);

const DEFAULT_ALLOWED_ORIGINS = [
  "https://alzahraa-optics.web.app",
  "https://alzahraa-optics.firebaseapp.com",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:5000",
  "http://127.0.0.1:5000",
];

const extraAllowedOrigins = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const allowedOriginsSet = new Set([
  ...DEFAULT_ALLOWED_ORIGINS,
  ...extraAllowedOrigins,
]);

const corsOptions = {
  origin: (origin, callback) => {
    if (!origin || allowedOriginsSet.has(origin)) {
      return callback(null, true);
    }
    const corsError = new Error("Origin not allowed by CORS");
    corsError.statusCode = 403;
    return callback(corsError);
  },
  methods: ["GET", "POST", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  optionsSuccessStatus: 204,
};

// ✅ قائمة صريحة بالنطاقات المسموح بها (الإنتاج والتطوير المحلي فقط)
app.use(cors(corsOptions));
app.options("*", cors(corsOptions));

// ✅ رؤوس الأمان HTTP
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
  })
);

// ✅ حد أقصى صغير لحجم جسم طلب JSON
app.use(express.json({ limit: "100kb" }));

// ✅ تحديد معدل الطلبات للمسارات العامة والحساسة
const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_GENERAL_MAX) || 100,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method === "OPTIONS",
  message: { error: "تم تجاوز الحد المسموح من الطلبات، يرجى المحاولة لاحقاً" },
});

const sensitiveLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_SENSITIVE_MAX) || 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method === "OPTIONS",
  message: { error: "تم تجاوز الحد المسموح من طلبات الإدارة، يرجى المحاولة لاحقاً" },
});

const orderLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_ORDER_MAX) || 10,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method === "OPTIONS",
  message: { error: "تم تجاوز الحد المسموح من محاولات إنشاء الطلبات، يرجى المحاولة لاحقاً" },
});

const adminUsersLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_ADMIN_USERS_MAX) || 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method === "OPTIONS",
  message: { error: "تم تجاوز الحد المسموح من طلبات إدارة المدراء، يرجى المحاولة لاحقاً" },
});

app.use(generalLimiter);
app.use("/sign-upload", sensitiveLimiter);
app.use("/delete-images", sensitiveLimiter);
app.use("/orders", orderLimiter);
app.use("/api/admin/users", adminUsersLimiter);

// ✅ فحص حالة الخادم دون كشف أي إعدادات
app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

// ✅ استخدام المسارات
app.use("/", deleteImagesRoute);
app.use("/", cloudinaryUploadRoute);
app.use("/", ordersRoute);
app.use("/api/admin/users", adminUsersRoute);

// ✅ معالج أخطاء آمن يمنع تسريب تفاصيل الخادم
app.use((err, _req, res, _next) => {
  if (err?.type === "entity.too.large") {
    return res.status(413).json({ error: "حجم البيانات المرسلة يتجاوز الحد المسموح (100kb)" });
  }
  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({ error: "تنسيق بيانات JSON غير صالح" });
  }
  if (err?.statusCode === 403) {
    return res.status(403).json({ error: "غير مصرح لهذا النطاق بالوصول" });
  }
  return res.status(500).json({ error: "حدث خطأ غير متوقع في الخادم" });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`🚀 الخادم يعمل على http://localhost:${PORT}`);
  });
}

module.exports = app;
