const admin = require("firebase-admin");

const normalizePrivateKey = (key) =>
  typeof key === "string" ? key.replace(/\\n/g, "\n").trim() : "";

/**
 * Builds Firebase Admin credential exclusively from environment variables.
 * Supports either FIREBASE_SERVICE_ACCOUNT_JSON or individual
 * FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY variables.
 */
const buildCredentialFromEnv = () => {
  const serviceAccountRaw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (serviceAccountRaw) {
    let parsed;
    try {
      parsed = JSON.parse(serviceAccountRaw);
    } catch (_err) {
      throw new Error("تنسيق FIREBASE_SERVICE_ACCOUNT_JSON غير صالح");
    }

    if (parsed.private_key) {
      parsed.private_key = normalizePrivateKey(parsed.private_key);
    }

    if (!parsed.project_id || !parsed.client_email || !parsed.private_key) {
      throw new Error("بيانات حساب خدمة Firebase غير مكتملة");
    }

    return {
      credential: admin.credential.cert(parsed),
      projectId: parsed.project_id,
    };
  }

  const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY);

  if (projectId && clientEmail && privateKey) {
    return {
      credential: admin.credential.cert({
        projectId,
        clientEmail,
        privateKey,
      }),
      projectId,
    };
  }

  if (process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()) {
    return {
      credential: admin.credential.applicationDefault(),
      projectId: projectId || undefined,
    };
  }

  throw new Error("إعدادات Firebase Admin غير مكتملة في متغيرات البيئة");
};

/**
 * Returns the initialized singleton Firebase Admin app instance.
 */
const getFirebaseAdmin = () => {
  if (admin.apps.length > 0) {
    return admin.app();
  }

  const { credential, projectId } = buildCredentialFromEnv();
  return admin.initializeApp({
    credential,
    ...(projectId ? { projectId } : {}),
  });
};

const getAuth = () => admin.auth(getFirebaseAdmin());
const getFirestore = () => admin.firestore(getFirebaseAdmin());

module.exports = {
  getFirebaseAdmin,
  getAuth,
  getFirestore,
};
