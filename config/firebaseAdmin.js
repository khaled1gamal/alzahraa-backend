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

const normalizePrivateKey = (key) => {
  const unquoted = stripSurroundingQuotes(key);
  return unquoted
    .replace(/\\r\\n/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\r\n/g, "\n")
    .trim();
};

const createConfigError = (message) => {
  const err = new Error(message);
  err.code = "SERVER_CONFIG_ERROR";
  return err;
};

/**
 * Builds Firebase Admin credential exclusively from environment variables.
 * Supports either FIREBASE_SERVICE_ACCOUNT_JSON or individual
 * FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY variables.
 */
const buildCredentialFromEnv = (cert, applicationDefault) => {
  const serviceAccountRaw = stripSurroundingQuotes(
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON
  );
  if (serviceAccountRaw) {
    let parsed;
    try {
      parsed = JSON.parse(serviceAccountRaw);
    } catch (_err) {
      throw createConfigError("تنسيق FIREBASE_SERVICE_ACCOUNT_JSON غير صالح");
    }

    if (parsed.private_key) {
      parsed.private_key = normalizePrivateKey(parsed.private_key);
    }

    if (!parsed.project_id || !parsed.client_email || !parsed.private_key) {
      throw createConfigError("بيانات حساب خدمة Firebase غير مكتملة");
    }

    try {
      return {
        credential: cert(parsed),
        projectId: parsed.project_id,
      };
    } catch (err) {
      throw createConfigError(
        `تعذر قراءة مفتاح حساب خدمة Firebase: ${err.message}`
      );
    }
  }

  const projectId = stripSurroundingQuotes(process.env.FIREBASE_PROJECT_ID);
  const clientEmail = stripSurroundingQuotes(process.env.FIREBASE_CLIENT_EMAIL);
  const privateKey = normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY);

  if (projectId && clientEmail && privateKey) {
    try {
      return {
        credential: cert({
          projectId,
          clientEmail,
          privateKey,
        }),
        projectId,
      };
    } catch (err) {
      throw createConfigError(`تعذر قراءة مفتاح Firebase الخاص: ${err.message}`);
    }
  }

  if (process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()) {
    return {
      credential: applicationDefault(),
      projectId: projectId || undefined,
    };
  }

  throw createConfigError("إعدادات Firebase Admin غير مكتملة في متغيرات البيئة");
};

/**
 * Returns the initialized singleton Firebase Admin app instance.
 * Lazy-loads firebase-admin submodules so OPTIONS preflight never fails on cold start.
 */
const getFirebaseAdmin = () => {
  const {
    initializeApp,
    getApp,
    getApps,
    cert,
    applicationDefault,
  } = require("firebase-admin/app");

  if (getApps().length > 0) {
    return getApp();
  }

  const { credential, projectId } = buildCredentialFromEnv(
    cert,
    applicationDefault
  );
  return initializeApp({
    credential,
    ...(projectId ? { projectId } : {}),
  });
};

const getAuth = () => {
  const { getAuth: getFirebaseAuth } = require("firebase-admin/auth");
  return getFirebaseAuth(getFirebaseAdmin());
};

const getFirestore = () => {
  const {
    getFirestore: getFirebaseFirestore,
  } = require("firebase-admin/firestore");
  return getFirebaseFirestore(getFirebaseAdmin());
};

const getFirestoreRestContext = async () => {
  const app = getFirebaseAdmin();
  const projectId =
    app.options?.projectId ||
    stripSurroundingQuotes(process.env.FIREBASE_PROJECT_ID) ||
    "alzahraa-optics";

  const tokenResult = await app.options.credential.getAccessToken();
  if (!tokenResult?.access_token) {
    throw createConfigError("تعذر الحصول على رمز وصول Firebase Admin");
  }

  return {
    projectId,
    accessToken: tokenResult.access_token,
  };
};

module.exports = {
  getFirebaseAdmin,
  getAuth,
  getFirestore,
  getFirestoreRestContext,
};
