const express = require("express");
const { getAuth } = require("../config/firebaseAdmin");
const { requireOwner } = require("../middleware/requireOwner");

const router = express.Router();

const toSafeUser = (user) => ({
  uid: user.uid,
  email: typeof user.email === "string" ? user.email.trim() : "",
  displayName: user.displayName || "",
  isAdmin: user.customClaims?.admin === true,
  isOwner: user.customClaims?.owner === true,
  disabled: user.disabled === true,
});

const hasEmailAndIsNotAnonymous = (user) => {
  const hasEmail =
    typeof user.email === "string" && user.email.trim() !== "";
  const isAnonymous =
    user.isAnonymous === true ||
    (Array.isArray(user.providerData) &&
      user.providerData.some(
        (provider) => provider.providerId === "anonymous"
      ));

  return hasEmail && !isAnonymous;
};

router.get("/", requireOwner, async (req, res, next) => {
  try {
    const auth = getAuth();
    const users = [];
    let pageToken;

    do {
      const page = await auth.listUsers(1000, pageToken);
      const eligibleUsers = page.users
        .filter(hasEmailAndIsNotAnonymous)
        .map(toSafeUser);
      users.push(...eligibleUsers);
      pageToken = page.pageToken;
    } while (pageToken);

    return res.json({ users });
  } catch (error) {
    return next(error);
  }
});

router.post("/toggle-admin", requireOwner, async (req, res, next) => {
  const uid = typeof req.body?.uid === "string" ? req.body.uid.trim() : "";
  const { makeAdmin } = req.body || {};

  if (!uid || uid.length > 128 || typeof makeAdmin !== "boolean") {
    return res.status(400).json({ error: "بيانات تعديل صلاحية المدير غير صالحة" });
  }

  if (uid === req.user.uid) {
    return res.status(403).json({ error: "لا يمكنك تعديل صلاحية حسابك" });
  }

  try {
    const auth = getAuth();
    const targetUser = await auth.getUser(uid);
    if (targetUser.customClaims?.owner === true) {
      return res.status(403).json({ error: "لا يمكن تعديل صلاحية مالك رئيسي آخر" });
    }

    await auth.setCustomUserClaims(uid, {
      ...(targetUser.customClaims || {}),
      admin: makeAdmin,
    });

    const updatedUser = await auth.getUser(uid);
    return res.json({ user: toSafeUser(updatedUser) });
  } catch (error) {
    if (error?.code === "auth/user-not-found") {
      return res.status(404).json({ error: "المستخدم غير موجود" });
    }
    return next(error);
  }
});

module.exports = router;
