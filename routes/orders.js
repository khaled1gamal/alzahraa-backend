const express = require("express");
const { getFirestore } = require("../config/firebaseAdmin");
const { requireUser } = require("../middleware/requireUser");

const router = express.Router();
const MAX_ITEMS = 30;
const MAX_QUANTITY_PER_ITEM = 99;

const orderError = (status, code, error, details = {}) => {
  const err = new Error(error);
  err.status = status;
  err.code = code;
  err.details = details;
  return err;
};

const toMoney = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

const normalizeCode = (value) => String(value || "").trim().toUpperCase();
const normalizeName = (value) => String(value || "").trim().replace(/\s+/g, " ");

const valueOrEmpty = (value, maxLength) => {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
};

const dateOnly = (value) => {
  if (!value) return "";
  if (typeof value === "string") return value.slice(0, 10);
  if (typeof value.toDate === "function") return value.toDate().toISOString().slice(0, 10);
  return "";
};

const normaliseItems = (items) => {
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_ITEMS) {
    throw orderError(400, "INVALID_ITEMS", "بيانات المنتجات غير صالحة");
  }

  const quantitiesByProduct = new Map();
  for (const item of items) {
    const productId = typeof item?.productId === "string" ? item.productId.trim() : "";
    const quantity = Number(item?.quantity);
    if (
      !productId ||
      productId.length > 128 ||
      !Number.isSafeInteger(quantity) ||
      quantity < 1 ||
      quantity > MAX_QUANTITY_PER_ITEM
    ) {
      throw orderError(400, "INVALID_ITEMS", "بيانات المنتجات غير صالحة");
    }

    const totalQuantity = (quantitiesByProduct.get(productId) || 0) + quantity;
    if (totalQuantity > MAX_QUANTITY_PER_ITEM) {
      throw orderError(400, "INVALID_ITEMS", "الكمية المطلوبة غير صالحة");
    }
    quantitiesByProduct.set(productId, totalQuantity);
  }

  return [...quantitiesByProduct.entries()].map(([productId, quantity]) => ({
    productId,
    quantity,
  }));
};

const normaliseCustomer = (customer) => {
  const data = customer && typeof customer === "object" ? customer : {};
  const customerData = {
    name: valueOrEmpty(data.name, 120),
    phone: valueOrEmpty(data.phone, 30),
    area: valueOrEmpty(data.area, 160),
    street: valueOrEmpty(data.street, 160),
    buildingNumber: valueOrEmpty(data.buildingNumber, 50),
    additionalDetails: valueOrEmpty(data.additionalDetails, 250),
    email: valueOrEmpty(data.email, 160),
    city: valueOrEmpty(data.city, 120),
  };

  if (
    !customerData.name ||
    !customerData.phone ||
    !customerData.city ||
    !customerData.area ||
    !customerData.street ||
    !customerData.buildingNumber ||
    !customerData.additionalDetails
  ) {
    throw orderError(400, "INVALID_CUSTOMER", "بيانات العميل والعنوان غير مكتملة");
  }

  return customerData;
};

const calculateCouponDiscount = ({ coupon, subtotal, items, today }) => {
  if (coupon.active === false || coupon.enabled === false || coupon.isActive === false) {
    throw orderError(400, "INVALID_COUPON", "كود الخصم غير صالح");
  }

  const startDate = dateOnly(coupon.startDate);
  const endDate = dateOnly(coupon.endDate);
  if ((startDate && today < startDate) || (endDate && today > endDate)) {
    throw orderError(400, "INVALID_COUPON", "كود الخصم غير صالح");
  }

  const minimumOrder = Number(
    coupon.minimumOrderAmount ?? coupon.minOrderAmount ?? coupon.minPurchase ?? 0
  );
  if (Number.isFinite(minimumOrder) && minimumOrder > subtotal) {
    throw orderError(400, "COUPON_CONDITIONS_NOT_MET", "لا تنطبق شروط كود الخصم على هذا الطلب");
  }

  const eligibleProductIds = Array.isArray(coupon.eligibleProductIds)
    ? coupon.eligibleProductIds.map(String)
    : null;
  const excludedProductIds = new Set(
    Array.isArray(coupon.excludedProductIds) ? coupon.excludedProductIds.map(String) : []
  );
  if (
    (eligibleProductIds && !items.some((item) => eligibleProductIds.includes(item.id))) ||
    items.some((item) => excludedProductIds.has(item.id))
  ) {
    throw orderError(400, "COUPON_CONDITIONS_NOT_MET", "لا تنطبق شروط كود الخصم على هذا الطلب");
  }

  const usageLimit = Number(coupon.usageLimit ?? coupon.maxUses);
  const usageCount = Number(coupon.usageCount || 0);
  if (Number.isFinite(usageLimit) && usageLimit >= 0 && usageCount >= usageLimit) {
    throw orderError(400, "COUPON_USAGE_LIMIT_REACHED", "تم استخدام كود الخصم للحد المسموح");
  }

  const discountValue = Number(coupon.discountValue);
  if (!Number.isFinite(discountValue) || discountValue <= 0) {
    throw orderError(400, "INVALID_COUPON", "كود الخصم غير صالح");
  }

  let discount = coupon.discountType === "percentage"
    ? subtotal * Math.min(discountValue, 100) / 100
    : discountValue;
  const maxDiscount = Number(coupon.maxDiscount);
  if (Number.isFinite(maxDiscount) && maxDiscount >= 0) {
    discount = Math.min(discount, maxDiscount);
  }
  return toMoney(Math.min(discount, subtotal));
};

router.post("/orders/quote", requireUser, async (req, res, next) => {
  try {
    const itemsRequest = normaliseItems(req.body?.items);
    const promoCode = normalizeCode(req.body?.promoCode);
    const db = getFirestore();
    const productSnapshots = await Promise.all(
      itemsRequest.map(({ productId }) => db.collection("products").doc(productId).get())
    );

    const orderItems = productSnapshots.map((productSnapshot, index) => {
      const requested = itemsRequest[index];
      if (!productSnapshot.exists) {
        throw orderError(409, "PRODUCT_UNAVAILABLE", "أحد المنتجات لم يعد متاحاً", {
          product: { id: requested.productId, name: "", availableQuantity: 0, requestedQuantity: requested.quantity },
        });
      }

      const product = productSnapshot.data();
      const availableQuantity = Number(product.quantity);
      const price = Number(product.price);
      if (!Number.isSafeInteger(availableQuantity) || availableQuantity < requested.quantity) {
        throw orderError(409, "OUT_OF_STOCK", "الكمية المطلوبة لم تعد متاحة", {
          product: {
            id: requested.productId,
            name: valueOrEmpty(product.name, 200),
            availableQuantity: Number.isSafeInteger(availableQuantity) ? Math.max(availableQuantity, 0) : 0,
            requestedQuantity: requested.quantity,
          },
        });
      }
      if (!Number.isFinite(price) || price < 0) {
        throw orderError(409, "PRODUCT_UNAVAILABLE", "أحد المنتجات لم يعد متاحاً", {
          product: { id: requested.productId, name: valueOrEmpty(product.name, 200), availableQuantity, requestedQuantity: requested.quantity },
        });
      }

      return {
        id: productSnapshot.id,
        name: valueOrEmpty(product.name, 200),
        price: toMoney(price),
        quantity: requested.quantity,
      };
    });

    const subtotal = toMoney(orderItems.reduce((sum, item) => sum + item.price * item.quantity, 0));
    let discount = 0;
    let coupon = null;
    if (promoCode) {
      const couponSnapshot = await db.collection("coupons").where("code", "==", promoCode).limit(1).get();
      if (couponSnapshot.empty) {
        throw orderError(400, "INVALID_COUPON", "كود الخصم غير صالح");
      }
      const couponData = couponSnapshot.docs[0].data();
      discount = calculateCouponDiscount({
        coupon: couponData,
        subtotal,
        items: orderItems,
        today: new Date().toISOString().slice(0, 10),
      });
      coupon = {
        code: promoCode,
        discountType: couponData.discountType,
        discountValue: Number(couponData.discountValue),
      };
    }

    return res.json({ quote: { subtotal, discount, coupon } });
  } catch (error) {
    if (error?.status && error?.code) {
      return res.status(error.status).json({
        error: error.message,
        code: error.code,
        ...error.details,
      });
    }
    return next(error);
  }
});

router.post("/orders", requireUser, async (req, res, next) => {
  try {
    const itemsRequest = normaliseItems(req.body?.items);
    const customer = normaliseCustomer(req.body?.customer);
    const shipping = req.body?.shipping && typeof req.body.shipping === "object" ? req.body.shipping : {};
    const shippingRateId = typeof shipping.rateId === "string" ? shipping.rateId.trim() : "";
    const selectedProvince = valueOrEmpty(shipping.province, 120);
    const selectedArea = valueOrEmpty(shipping.area, 160);
    const promoCode = normalizeCode(req.body?.promoCode);

    if (!shippingRateId || shippingRateId.length > 128 || !selectedProvince || !selectedArea) {
      throw orderError(400, "INVALID_SHIPPING", "يرجى اختيار محافظة ومنطقة صالحتين للشحن");
    }
    if (selectedProvince !== customer.city || selectedArea !== customer.area) {
      throw orderError(400, "INVALID_SHIPPING", "بيانات الشحن غير متطابقة");
    }

    const db = getFirestore();
    const orderRef = db.collection("orders").doc();
    const today = new Date().toISOString().slice(0, 10);

    const order = await db.runTransaction(async (transaction) => {
      const productSnapshots = await Promise.all(
        itemsRequest.map(({ productId }) => transaction.get(db.collection("products").doc(productId)))
      );
      const shippingRateRef = db.collection("shipping_rates").doc(shippingRateId);
      const shippingRateSnapshotPromise = transaction.get(shippingRateRef);
      const settingsSnapshotPromise = transaction.get(db.collection("shipping_settings").doc("config"));
      const couponQueryPromise = promoCode
        ? transaction.get(db.collection("coupons").where("code", "==", promoCode).limit(1))
        : Promise.resolve(null);

      const [shippingRateSnapshot, settingsSnapshot, couponSnapshot] = await Promise.all([
        shippingRateSnapshotPromise,
        settingsSnapshotPromise,
        couponQueryPromise,
      ]);

      if (!shippingRateSnapshot.exists) {
        throw orderError(400, "INVALID_SHIPPING", "وجهة الشحن المختارة غير متاحة");
      }
      const shippingRate = shippingRateSnapshot.data();
      if (normalizeName(shippingRate.name) !== normalizeName(selectedProvince)) {
        throw orderError(400, "INVALID_SHIPPING", "وجهة الشحن المختارة غير متاحة");
      }
      const configuredShippingCost = Number(shippingRate.cost);
      if (!Number.isFinite(configuredShippingCost) || configuredShippingCost < 0) {
        throw orderError(400, "INVALID_SHIPPING", "تسعير الشحن غير صالح");
      }

      const orderItems = [];
      for (let index = 0; index < productSnapshots.length; index += 1) {
        const productSnapshot = productSnapshots[index];
        const requested = itemsRequest[index];
        if (!productSnapshot.exists) {
          throw orderError(409, "PRODUCT_UNAVAILABLE", "أحد المنتجات لم يعد متاحاً", {
            product: { id: requested.productId, name: "", availableQuantity: 0, requestedQuantity: requested.quantity },
          });
        }

        const product = productSnapshot.data();
        const availableQuantity = Number(product.quantity);
        const price = Number(product.price);
        if (!Number.isSafeInteger(availableQuantity) || availableQuantity < requested.quantity) {
          throw orderError(409, "OUT_OF_STOCK", "الكمية المطلوبة لم تعد متاحة", {
            product: {
              id: requested.productId,
              name: valueOrEmpty(product.name, 200),
              availableQuantity: Number.isSafeInteger(availableQuantity) ? Math.max(availableQuantity, 0) : 0,
              requestedQuantity: requested.quantity,
            },
          });
        }
        if (!Number.isFinite(price) || price < 0) {
          throw orderError(409, "PRODUCT_UNAVAILABLE", "أحد المنتجات لم يعد متاحاً", {
            product: { id: requested.productId, name: valueOrEmpty(product.name, 200), availableQuantity, requestedQuantity: requested.quantity },
          });
        }

        orderItems.push({
          id: productSnapshot.id,
          name: valueOrEmpty(product.name, 200),
          price: toMoney(price),
          quantity: requested.quantity,
        });
      }

      const subtotal = toMoney(orderItems.reduce((sum, item) => sum + item.price * item.quantity, 0));
      let discount = 0;
      let couponRef = null;
      if (promoCode) {
        if (couponSnapshot.empty) {
          throw orderError(400, "INVALID_COUPON", "كود الخصم غير صالح");
        }
        const couponDocument = couponSnapshot.docs[0];
        couponRef = couponDocument.ref;
        discount = calculateCouponDiscount({
          coupon: couponDocument.data(),
          subtotal,
          items: orderItems,
          today,
        });
      }

      const freeShippingThreshold = Number(settingsSnapshot.data()?.freeShippingThreshold || 0);
      const freeShipping = Number.isFinite(freeShippingThreshold) && freeShippingThreshold > 0 && subtotal >= freeShippingThreshold;
      const shippingCost = freeShipping ? 0 : toMoney(configuredShippingCost);
      const total = toMoney(subtotal - discount + shippingCost);

      for (let index = 0; index < orderItems.length; index += 1) {
        const item = orderItems[index];
        transaction.update(productSnapshots[index].ref, {
          quantity: productSnapshots[index].data().quantity - item.quantity,
        });
      }
      if (couponRef) {
        transaction.update(couponRef, { usageCount: Number(couponSnapshot.docs[0].data().usageCount || 0) + 1 });
      }

      const createdAt = new Date().toISOString();
      const savedOrder = {
        customerId: req.user.uid,
        customer,
        items: orderItems,
        subtotal,
        total,
        discount,
        promoCode: promoCode || null,
        shippingCost,
        freeShipping,
        shipping: { rateId: shippingRateRef.id, province: shippingRate.name, area: selectedArea },
        paymentMethod: "كاش",
        status: "قيد المراجعة",
        createdAt,
      };
      transaction.set(orderRef, savedOrder);
      return { id: orderRef.id, ...savedOrder };
    });

    return res.status(201).json({ order });
  } catch (error) {
    if (error?.status && error?.code) {
      return res.status(error.status).json({
        error: error.message,
        code: error.code,
        ...error.details,
      });
    }
    return next(error);
  }
});

module.exports = router;
