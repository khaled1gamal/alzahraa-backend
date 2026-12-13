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
 * Builds Firebase Admin credentials from the standard individual environment
 * variables: FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY.
 */
const buildCredentialFromEnv = (cert) => {
  const projectId = stripSurroundingQuotes(process.env.FIREBASE_PROJECT_ID);
  const clientEmail = stripSurroundingQuotes(process.env.FIREBASE_CLIENT_EMAIL);
  const privateKey = normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY);

  if (!projectId || !clientEmail || !privateKey) {
    throw createConfigError(
      "يجب ضبط FIREBASE_PROJECT_ID وFIREBASE_CLIENT_EMAIL وFIREBASE_PRIVATE_KEY"
    );
  }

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
};

/**
 * Returns the initialized singleton Firebase Admin app instance.
 * Lazy-loads firebase-admin submodules so OPTIONS preflight never fails on cold start.
 */
const getFirebaseAdmin = () => {
  const { initializeApp, getApp, getApps, cert } = require("firebase-admin/app");

  if (getApps().length > 0) {
    return getApp();
  }

  const { credential, projectId } = buildCredentialFromEnv(cert);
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
