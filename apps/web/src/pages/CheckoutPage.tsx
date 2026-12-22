import React, { useState, useMemo, useEffect } from "react";
import { useNavigate, Link } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { useCart } from "../contexts/CartContext";
import { getOrderErrorMessage, ordersApi } from "../api/orders.api";
import { paymentsApi } from "../api/payments.api";
import type { PaymentMethod } from "../types/order.types";
import type { Product } from "../types/product.types";
import { formatCurrency } from "../utils/formatCurrency";
import { detectShippingZone, calculateShippingFee, getZoneLabel, FREE_SHIPPING_THRESHOLD } from "../utils/shipping";
import { Button } from "../components/common/Button";
import { VietQrPaymentPanel } from "../features/payment/VietQrPaymentPanel";
import { ArrowLeft, ShoppingBag, Sparkles, AlertCircle, User, Phone, MapPin, MessageSquare, CreditCard, Truck, Gift } from "lucide-react";
import { useToast } from "../contexts/ToastContext";

type PaymentOption = {
  method: PaymentMethod;
  title: string;
  desc: string;
  badge: string;
};

const CASH_PAYMENT_OPTION: PaymentOption = {
  method: "CASH",
  title: "Tiền mặt khi nhận hàng (CASH)",
  desc: "Thanh toán trực tiếp cho nhân viên giao hàng khi nhận được sản phẩm.",
  badge: "COD",
};

const VIETQR_PAYMENT_OPTION: PaymentOption = {
  method: "VIET_QR",
  title: "Chuyển khoản VietQR",
  desc: "Quét mã QR ngân hàng ngay trong trang, hệ thống tự động xác nhận thanh toán.",
  badge: "Tự động",
};

type AdministrativeArea = { code: number; name: string };
type CheckoutField =
  | "shippingName"
  | "shippingPhone"
  | "province"
  | "district"
  | "ward"
  | "address"
  | "note";
type FieldErrors = Partial<Record<CheckoutField, string>>;

const VN_PHONE_REGEX = /^(0|\+84)(3|5|7|8|9)\d{8}$/;
const HAS_LETTER_REGEX = /\p{L}/u;
const normalizePhone = (value: string) => value.replace(/[\s.-]+/g, "").trim();

const CHECKOUT_DRAFT_TTL_MS = 10 * 60 * 1000; // 10 phút

type CheckoutDraft = {
  shippingName: string;
  shippingPhone: string;
  selectedProvinceCode: number | "";
  selectedDistrictCode: number | "";
  selectedWardCode: number | "";
  address: string;
  note: string;
  paymentMethod: PaymentMethod;
  savedAt: number;
};

const getCheckoutDraftKey = (userId?: string): string | null =>
  userId ? `checkout_draft_${userId}` : null;

const parseAreaCode = (value: unknown): number | "" => {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  return "";
};

const readCheckoutDraft = (storageKey: string | null): CheckoutDraft | null => {
  if (!storageKey) return null;
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CheckoutDraft>;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.savedAt !== "number" ||
      Date.now() - parsed.savedAt > CHECKOUT_DRAFT_TTL_MS
    ) {
      localStorage.removeItem(storageKey);
      return null;
    }
    const method: PaymentMethod =
      parsed.paymentMethod === "VIET_QR" || parsed.paymentMethod === "CASH"
        ? parsed.paymentMethod
        : "CASH";
    return {
      shippingName: typeof parsed.shippingName === "string" ? parsed.shippingName : "",
      shippingPhone: typeof parsed.shippingPhone === "string" ? parsed.shippingPhone : "",
      selectedProvinceCode: parseAreaCode(parsed.selectedProvinceCode),
      selectedDistrictCode: parseAreaCode(parsed.selectedDistrictCode),
      selectedWardCode: parseAreaCode(parsed.selectedWardCode),
      address: typeof parsed.address === "string" ? parsed.address : "",
      note: typeof parsed.note === "string" ? parsed.note : "",
      paymentMethod: method,
      savedAt: parsed.savedAt,
    };
  } catch {
    localStorage.removeItem(storageKey);
    return null;
  }
};

export const CheckoutPage: React.FC = () => {
  const { user } = useAuth();
  const { items, totalAmount: subtotal, clearCart } = useCart();
  const navigate = useNavigate();
  const toast = useToast();

  const draftKey = getCheckoutDraftKey(user?.id);
  const [initialDraft] = useState<CheckoutDraft | null>(() => readCheckoutDraft(draftKey));

  const [shippingName, setShippingName] = useState(() => initialDraft?.shippingName ?? "");
  const [shippingPhone, setShippingPhone] = useState(() => initialDraft?.shippingPhone ?? "");
  const [address, setAddress] = useState(() => initialDraft?.address ?? "");
  const [note, setNote] = useState(() => initialDraft?.note ?? "");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(
    () => initialDraft?.paymentMethod ?? "CASH"
  );
  const [vietqrEnabled, setVietqrEnabled] = useState(false);
  const [vietQrOrderId, setVietQrOrderId] = useState<string | null>(null);

  useEffect(() => {
    if (vietQrOrderId) {
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    }
  }, [vietQrOrderId]);

  useEffect(() => {
    let active = true;
    paymentsApi
      .getVietQrConfig()
      .then((cfg) => {
        if (!active) return;
        const ready =
          Boolean(cfg.enabled) &&
          Boolean(cfg.bankName?.trim()) &&
          Boolean(cfg.accountNumber?.trim()) &&
          Boolean(cfg.accountName?.trim());
        setVietqrEnabled(ready);
        if (!ready) {
          setPaymentMethod((prev) => (prev === "VIET_QR" ? "CASH" : prev));
        }
      })
      .catch(() => {
        if (!active) return;
        setVietqrEnabled(false);
        setPaymentMethod((prev) => (prev === "VIET_QR" ? "CASH" : prev));
      });
    return () => {
      active = false;
    };
  }, []);

  const paymentOptions = useMemo(
    () => (vietqrEnabled ? [CASH_PAYMENT_OPTION, VIETQR_PAYMENT_OPTION] : [CASH_PAYMENT_OPTION]),
    [vietqrEnabled]
  );

  // Location states
  const [provinces, setProvinces] = useState<AdministrativeArea[]>([]);
  const [districts, setDistricts] = useState<AdministrativeArea[]>([]);
  const [wards, setWards] = useState<AdministrativeArea[]>([]);

  const [selectedProvinceCode, setSelectedProvinceCode] = useState<number | "">(
    () => initialDraft?.selectedProvinceCode ?? ""
  );
  const [selectedDistrictCode, setSelectedDistrictCode] = useState<number | "">(
    () => initialDraft?.selectedDistrictCode ?? ""
  );
  const [selectedWardCode, setSelectedWardCode] = useState<number | "">(
    () => initialDraft?.selectedWardCode ?? ""
  );
  const [locationError, setLocationError] = useState<string | null>(null);
  const [locationReloadKey, setLocationReloadKey] = useState(0);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const hasDraftContent = Boolean(
    shippingName.trim() ||
      shippingPhone.trim() ||
      selectedProvinceCode ||
      selectedDistrictCode ||
      selectedWardCode ||
      address.trim() ||
      note.trim() ||
      paymentMethod !== "CASH"
  );

  useEffect(() => {
    if (!draftKey || vietQrOrderId) return;
    if (!hasDraftContent) {
      localStorage.removeItem(draftKey);
      return;
    }
    const draft: CheckoutDraft = {
      shippingName,
      shippingPhone,
      selectedProvinceCode,
      selectedDistrictCode,
      selectedWardCode,
      address,
      note,
      paymentMethod,
      savedAt: Date.now(),
    };
    try {
      localStorage.setItem(draftKey, JSON.stringify(draft));
    } catch {
      // Ignore storage quota errors
    }
  }, [
    draftKey,
    vietQrOrderId,
    hasDraftContent,
    shippingName,
    shippingPhone,
    selectedProvinceCode,
    selectedDistrictCode,
    selectedWardCode,
    address,
    note,
    paymentMethod,
  ]);

  const handleClearDraft = () => {
    setShippingName("");
    setShippingPhone("");
    setSelectedProvinceCode("");
    setSelectedDistrictCode("");
    setSelectedWardCode("");
    setDistricts([]);
    setWards([]);
    setAddress("");
    setNote("");
    setPaymentMethod("CASH");
    setFieldErrors({});
    if (draftKey) {
      localStorage.removeItem(draftKey);
    }
    toast.info("Đã xóa thông tin đặt hàng đã lưu.");
  };

  const clearFieldError = (field: CheckoutField) => {
    setFieldErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
  };

  useEffect(() => {
    const request = new AbortController();
    fetch("https://provinces.open-api.vn/api/p/", { signal: request.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data: AdministrativeArea[]) => {
        if (!request.signal.aborted) {
          setProvinces(Array.isArray(data) ? data : []);
          setLocationError(null);
        }
      })
      .catch((error: unknown) => {
        if (!request.signal.aborted) {
          console.error(error);
          setLocationError("Không thể tải danh sách Tỉnh / Thành phố. Vui lòng thử lại.");
        }
      });
    return () => request.abort();
  }, [locationReloadKey]);

  useEffect(() => {
    if (!selectedProvinceCode) return;
    const request = new AbortController();
    fetch(`https://provinces.open-api.vn/api/p/${selectedProvinceCode}?depth=2`, { signal: request.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data: { districts?: AdministrativeArea[] }) => {
        if (!request.signal.aborted) {
          setDistricts(data.districts || []);
          setLocationError(null);
        }
      })
      .catch((error: unknown) => {
        if (!request.signal.aborted) {
          console.error(error);
          setLocationError("Không thể tải danh sách Quận / Huyện. Vui lòng thử lại.");
        }
      });
    return () => request.abort();
  }, [selectedProvinceCode, locationReloadKey]);

  useEffect(() => {
    if (!selectedDistrictCode) return;
    const request = new AbortController();
    fetch(`https://provinces.open-api.vn/api/d/${selectedDistrictCode}?depth=2`, { signal: request.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data: { wards?: AdministrativeArea[] }) => {
        if (!request.signal.aborted) {
          setWards(data.wards || []);
          setLocationError(null);
        }
      })
      .catch((error: unknown) => {
        if (!request.signal.aborted) {
          console.error(error);
          setLocationError("Không thể tải danh sách Phường / Xã. Vui lòng thử lại.");
        }
      });
    return () => request.abort();
  }, [selectedDistrictCode, locationReloadKey]);

  const provinceName = useMemo(
    () => provinces.find((p) => p.code === selectedProvinceCode)?.name || "",
    [provinces, selectedProvinceCode]
  );
  const districtName = useMemo(
    () => districts.find((d) => d.code === selectedDistrictCode)?.name || "",
    [districts, selectedDistrictCode]
  );
  const wardName = useMemo(
    () => wards.find((w) => w.code === selectedWardCode)?.name || "",
    [wards, selectedWardCode]
  );

  const shippingAddress = [address, wardName, districtName, provinceName].filter(Boolean).join(", ");

  // Tính phí ship realtime
  const shippingZone = useMemo(() => detectShippingZone(shippingAddress), [shippingAddress]);
  const shippingFee = useMemo(() => calculateShippingFee(shippingZone, subtotal), [shippingZone, subtotal]);
  const grandTotal = subtotal + shippingFee;
  const remainForFreeShip = FREE_SHIPPING_THRESHOLD - subtotal;

  const [apiError, setApiError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const getCartProductId = (item: (typeof items)[number]) => {
    const product: Product & { product_id?: string } = item.product;
    return String(product.id ?? product.product_id ?? "").trim();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;
    setApiError(null);

    if (items.length === 0) {
      toast.warning("Giỏ hàng đang trống.");
      return;
    }

    const trimmedName = shippingName.trim();
    const cleanedPhone = normalizePhone(shippingPhone);
    const trimmedAddress = address.trim();
    const trimmedNote = note.trim();
    const nextErrors: FieldErrors = {};

    if (!trimmedName) {
      nextErrors.shippingName = "Vui lòng nhập họ tên người nhận.";
    } else if (trimmedName.length < 2 || trimmedName.length > 100 || !HAS_LETTER_REGEX.test(trimmedName)) {
      nextErrors.shippingName = "Họ tên phải từ 2 đến 100 ký tự và chứa chữ cái hợp lệ.";
    }

    if (!cleanedPhone) {
      nextErrors.shippingPhone = "Vui lòng nhập số điện thoại người nhận.";
    } else if (!VN_PHONE_REGEX.test(cleanedPhone)) {
      nextErrors.shippingPhone = "Số điện thoại không hợp lệ (ví dụ: 0901234567 hoặc +84901234567).";
    }

    if (!selectedProvinceCode || !provinceName) {
      nextErrors.province = "Vui lòng chọn Tỉnh / Thành phố.";
    }
    if (!selectedDistrictCode || !districtName) {
      nextErrors.district = "Vui lòng chọn Quận / Huyện.";
    }
    if (!selectedWardCode || !wardName) {
      nextErrors.ward = "Vui lòng chọn Phường / Xã.";
    }
    if (!trimmedAddress) {
      nextErrors.address = "Vui lòng nhập địa chỉ cụ thể (số nhà, tên đường...).";
    } else if (trimmedAddress.length < 3 || trimmedAddress.length > 250) {
      nextErrors.address = "Địa chỉ cụ thể phải từ 3 đến 250 ký tự.";
    }

    if (trimmedNote.length > 500) {
      nextErrors.note = "Ghi chú tối đa 500 ký tự.";
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      const firstError = Object.values(nextErrors).find(Boolean);
      if (firstError) toast.warning(firstError);
      return;
    }

    setFieldErrors({});

    if (items.some((item) => !getCartProductId(item))) {
      toast.warning("Sản phẩm trong giỏ hàng không hợp lệ.");
      return;
    }

    if (items.some((item) => !Number.isInteger(Number(item.quantity)) || Number(item.quantity) <= 0)) {
      toast.warning("Số lượng sản phẩm không hợp lệ.");
      return;
    }

    setIsLoading(true);
    toast.info("Đang tạo đơn hàng...");

    const payload = {
      items: items.map((item) => ({
        productId: getCartProductId(item),
        quantity: Number(item.quantity),
      })),
      shippingName: trimmedName,
      shippingPhone: cleanedPhone,
      shippingAddress: [trimmedAddress, wardName, districtName, provinceName].filter(Boolean).join(", "),
      paymentMethod,
      note: trimmedNote || undefined,
    };

    try {
      const createdOrder = await ordersApi.createOrder(payload);
      if (draftKey) {
        localStorage.removeItem(draftKey);
      }
      clearCart();

      if (paymentMethod === "VIET_QR") {
        setVietQrOrderId(createdOrder.id);
        toast.success("Tạo đơn hàng thành công. Vui lòng quét mã VietQR để hoàn tất thanh toán.");
        return;
      }

      toast.success("Tạo đơn hàng thành công.");
      navigate("/my-orders?success=true");
    } catch (err) {
      const message = getOrderErrorMessage(err, "Không thể tạo đơn hàng, vui lòng thử lại.");
      setApiError(message);
      toast.error(message);
    } finally {
      setIsLoading(false);
    }
  };

  if (vietQrOrderId) {
    return (
      <div className="py-6 sm:py-8 pb-16">
        <div className="max-w-4xl w-full mx-auto px-4 sm:px-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold uppercase tracking-widest text-[var(--color-cafe-brand)] flex items-center gap-1">
                <Sparkles size={12} /> Chuyển khoản ngân hàng
              </p>
              <h1 className="text-xl sm:text-2xl font-extrabold text-[var(--color-cafe-ink)]">
                Hoàn tất thanh toán VietQR
              </h1>
            </div>
            <Link
              to="/my-orders"
              className="text-xs font-semibold text-[var(--color-cafe-muted)] hover:text-[var(--color-cafe-brand)] hover:underline transition-colors"
            >
              Xem đơn hàng của tôi →
            </Link>
          </div>

          <VietQrPaymentPanel
            orderId={vietQrOrderId}
            onViewOrders={() => navigate("/my-orders")}
          />
        </div>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="max-w-md mx-auto my-20 text-center p-8 bg-slate-50 border border-slate-200 rounded-2xl">
        <p className="font-semibold text-slate-700 mb-4">Giỏ hàng của bạn trống</p>
        <Link to="/products">
          <Button size="sm">Mua sắm ngay</Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-12 pb-24">
      {/* Small Hero Header */}
      <section className="relative bg-[#1e130e] text-white py-16 px-4 text-center overflow-hidden">
        <div
          className="absolute inset-0 opacity-10 mix-blend-overlay bg-cover bg-center"
          style={{ backgroundImage: "url('/images/page-header-bg.jpg')" }}
        ></div>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 w-full relative z-10 flex flex-col items-center gap-2">
          <span className="text-[#c49b76] text-xs font-bold uppercase tracking-widest flex items-center gap-1">
            <Sparkles size={12} /> Hoàn tất đơn hàng
          </span>
          <h1 className="text-3xl sm:text-4xl font-extrabold font-serif">Thanh Toán</h1>
          <p className="text-sm text-amber-200/60 font-light max-w-md">
            Điền đầy đủ thông tin giao hàng và chọn phương thức thanh toán
          </p>
        </div>
      </section>

      {/* Main Content Container */}
      <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 flex flex-col gap-6">
        {/* Back button */}
        <div>
          <Link
            to="/cart"
            className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-500 hover:text-amber-800 transition-colors uppercase tracking-wider"
          >
            <ArrowLeft size={16} />
            <span>Quay lại giỏ hàng</span>
          </Link>
        </div>

        <div className="grid lg:grid-cols-3 gap-8 items-start">
          {/* Left Form */}
          <form
            onSubmit={handleSubmit}
            noValidate
            className="lg:col-span-2 bg-white border border-amber-900/5 rounded-3xl p-6 sm:p-10 shadow-xl space-y-8"
          >
            {apiError && (
              <div className="p-4 bg-rose-50 border border-rose-100 text-rose-800 text-sm font-semibold rounded-xl flex items-center gap-2">
                <AlertCircle size={16} className="text-rose-600 shrink-0" />
                <span>{apiError}</span>
              </div>
            )}

            {/* Shipping Info Section */}
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-900/5 pb-4">
                <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2 uppercase tracking-wider">
                  <ShoppingBag size={20} className="text-amber-800" /> Thông tin giao hàng
                </h3>
                {hasDraftContent && (
                  <button
                    type="button"
                    onClick={handleClearDraft}
                    className="text-xs font-semibold text-[var(--color-cafe-muted)] hover:text-rose-600 hover:underline transition-colors cursor-pointer"
                  >
                    Xóa thông tin đã lưu
                  </button>
                )}
              </div>

              {/* Shipping Name */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5 flex items-center gap-1.5">
                  <User size={14} className="text-amber-700" />
                  Họ và tên người nhận <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  aria-invalid={Boolean(fieldErrors.shippingName)}
                  placeholder="Nguyễn Văn A"
                  value={shippingName}
                  onChange={(e) => {
                    setShippingName(e.target.value);
                    clearFieldError("shippingName");
                  }}
                  className={`block w-full px-3.5 py-2.5 rounded-xl border text-sm outline-none transition placeholder-slate-400 text-slate-900 ${
                    fieldErrors.shippingName
                      ? "border-rose-400 focus:border-rose-500 focus:ring-2 focus:ring-rose-50"
                      : "border-slate-200 focus:border-amber-700 focus:ring-2 focus:ring-amber-50"
                  }`}
                />
                {fieldErrors.shippingName && (
                  <p role="alert" className="mt-1 text-xs text-rose-600">{fieldErrors.shippingName}</p>
                )}
              </div>

              {/* Phone */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5 flex items-center gap-1.5">
                  <Phone size={14} className="text-amber-700" />
                  Số điện thoại <span className="text-rose-500">*</span>
                </label>
                <input
                  type="tel"
                  required
                  maxLength={20}
                  aria-invalid={Boolean(fieldErrors.shippingPhone)}
                  placeholder="0901 234 567"
                  value={shippingPhone}
                  onChange={(e) => {
                    setShippingPhone(e.target.value);
                    clearFieldError("shippingPhone");
                  }}
                  className={`block w-full px-3.5 py-2.5 rounded-xl border text-sm outline-none transition placeholder-slate-400 text-slate-900 ${
                    fieldErrors.shippingPhone
                      ? "border-rose-400 focus:border-rose-500 focus:ring-2 focus:ring-rose-50"
                      : "border-slate-200 focus:border-amber-700 focus:ring-2 focus:ring-amber-50"
                  }`}
                />
                {fieldErrors.shippingPhone && (
                  <p role="alert" className="mt-1 text-xs text-rose-600">{fieldErrors.shippingPhone}</p>
                )}
              </div>

              {/* Address */}
              <div className="space-y-3">
                <label className="block text-sm font-semibold text-slate-700 flex items-center gap-1.5">
                  <MapPin size={14} className="text-amber-700" />
                  Địa chỉ giao hàng <span className="text-rose-500">*</span>
                </label>
                {locationError && (
                  <div role="alert" className="p-3 bg-amber-50 border border-amber-200 text-amber-900 text-xs rounded-xl flex items-center justify-between gap-2">
                    <span>{locationError}</span>
                    <button
                      type="button"
                      onClick={() => setLocationReloadKey((k) => k + 1)}
                      className="px-2.5 py-1 rounded-lg bg-amber-700 text-white font-semibold hover:bg-amber-800 shrink-0"
                    >
                      Thử lại
                    </button>
                  </div>
                )}
                <div className="grid gap-3">
                  <div>
                    <select
                      required
                      aria-invalid={Boolean(fieldErrors.province)}
                      value={selectedProvinceCode}
                      onChange={(e) => {
                        setSelectedProvinceCode(Number(e.target.value) || "");
                        setSelectedDistrictCode("");
                        setSelectedWardCode("");
                        setDistricts([]);
                        setWards([]);
                        clearFieldError("province");
                        clearFieldError("district");
                        clearFieldError("ward");
                      }}
                      className={`block w-full px-3.5 py-2.5 rounded-xl border text-sm outline-none transition text-slate-900 bg-white disabled:opacity-50 ${
                        fieldErrors.province
                          ? "border-rose-400 focus:border-rose-500 focus:ring-2 focus:ring-rose-50"
                          : "border-slate-200 focus:border-amber-700 focus:ring-2 focus:ring-amber-50"
                      }`}
                    >
                      <option value="">Chọn Tỉnh / Thành phố</option>
                      {provinces.map((p) => (
                        <option key={p.code} value={p.code}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    {fieldErrors.province && (
                      <p role="alert" className="mt-1 text-xs text-rose-600">{fieldErrors.province}</p>
                    )}
                  </div>

                  <div>
                    <select
                      required
                      aria-invalid={Boolean(fieldErrors.district)}
                      value={selectedDistrictCode}
                      onChange={(e) => {
                        setSelectedDistrictCode(Number(e.target.value) || "");
                        setSelectedWardCode("");
                        setWards([]);
                        clearFieldError("district");
                        clearFieldError("ward");
                      }}
                      disabled={!selectedProvinceCode || districts.length === 0}
                      className={`block w-full px-3.5 py-2.5 rounded-xl border text-sm outline-none transition text-slate-900 bg-white disabled:opacity-50 ${
                        fieldErrors.district
                          ? "border-rose-400 focus:border-rose-500 focus:ring-2 focus:ring-rose-50"
                          : "border-slate-200 focus:border-amber-700 focus:ring-2 focus:ring-amber-50"
                      }`}
                    >
                      <option value="">Chọn Quận / Huyện</option>
                      {districts.map((d) => (
                        <option key={d.code} value={d.code}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                    {fieldErrors.district && (
                      <p role="alert" className="mt-1 text-xs text-rose-600">{fieldErrors.district}</p>
                    )}
                  </div>

                  <div>
                    <select
                      required
                      aria-invalid={Boolean(fieldErrors.ward)}
                      value={selectedWardCode}
                      onChange={(e) => {
                        setSelectedWardCode(Number(e.target.value) || "");
                        clearFieldError("ward");
                      }}
                      disabled={!selectedDistrictCode || wards.length === 0}
                      className={`block w-full px-3.5 py-2.5 rounded-xl border text-sm outline-none transition text-slate-900 bg-white disabled:opacity-50 ${
                        fieldErrors.ward
                          ? "border-rose-400 focus:border-rose-500 focus:ring-2 focus:ring-rose-50"
                          : "border-slate-200 focus:border-amber-700 focus:ring-2 focus:ring-amber-50"
                      }`}
                    >
                      <option value="">Chọn Phường / Xã</option>
                      {wards.map((w) => (
                        <option key={w.code} value={w.code}>
                          {w.name}
                        </option>
                      ))}
                    </select>
                    {fieldErrors.ward && (
                      <p role="alert" className="mt-1 text-xs text-rose-600">{fieldErrors.ward}</p>
                    )}
                  </div>

                  <div>
                    <input
                      type="text"
                      required
                      maxLength={250}
                      aria-invalid={Boolean(fieldErrors.address)}
                      placeholder="Địa chỉ cụ thể (Số nhà, tên đường...)"
                      value={address}
                      onChange={(e) => {
                        setAddress(e.target.value);
                        clearFieldError("address");
                      }}
                      className={`block w-full px-3.5 py-2.5 rounded-xl border text-sm outline-none transition placeholder-slate-400 text-slate-900 ${
                        fieldErrors.address
                          ? "border-rose-400 focus:border-rose-500 focus:ring-2 focus:ring-rose-50"
                          : "border-slate-200 focus:border-amber-700 focus:ring-2 focus:ring-amber-50"
                      }`}
                    />
                    {fieldErrors.address && (
                      <p role="alert" className="mt-1 text-xs text-rose-600">{fieldErrors.address}</p>
                    )}
                  </div>
                </div>
              </div>

              {/* Note */}
              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5 flex items-center gap-1.5">
                  <MessageSquare size={14} className="text-amber-700" />
                  Ghi chú thêm <span className="text-slate-400 font-normal">(Tùy chọn)</span>
                </label>
                <textarea
                  rows={2}
                  maxLength={500}
                  aria-invalid={Boolean(fieldErrors.note)}
                  placeholder="Giao giờ hành chính, gọi điện trước khi giao..."
                  value={note}
                  onChange={(e) => {
                    setNote(e.target.value);
                    clearFieldError("note");
                  }}
                  className={`block w-full px-3.5 py-2.5 rounded-xl border text-sm outline-none transition placeholder-slate-400 text-slate-900 ${
                    fieldErrors.note
                      ? "border-rose-400 focus:border-rose-500 focus:ring-2 focus:ring-rose-50"
                      : "border-slate-200 focus:border-amber-700 focus:ring-2 focus:ring-amber-50"
                  }`}
                />
                {fieldErrors.note && (
                  <p role="alert" className="mt-1 text-xs text-rose-600">{fieldErrors.note}</p>
                )}
              </div>
            </div>

            {/* Payment Method Selector */}
            <div className="space-y-4">
              <h3 className="text-lg font-bold text-slate-800 border-b border-amber-900/5 pb-4 flex items-center gap-2 uppercase tracking-wider">
                <CreditCard size={20} className="text-amber-800" /> Phương thức thanh toán
              </h3>
              <div className="grid sm:grid-cols-2 gap-3.5">
                {paymentOptions.map((opt) => {
                  const selected = paymentMethod === opt.method;
                  return (
                    <label
                      key={opt.method}
                      className={`p-4 rounded-2xl border-2 cursor-pointer transition-colors duration-150 flex items-start gap-3 ${
                        selected
                          ? "border-[var(--color-cafe-brand)] bg-[var(--color-cafe-paper)] shadow-sm"
                          : "border-[var(--color-cafe-line)] hover:border-[var(--color-cafe-brand)]/60 hover:bg-[var(--color-cafe-paper)]/50 bg-white"
                      }`}
                    >
                      <input
                        type="radio"
                        name="paymentMethod"
                        value={opt.method}
                        checked={selected}
                        onChange={() => setPaymentMethod(opt.method)}
                        className="mt-1 accent-[var(--color-cafe-brand)]"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-sm text-[var(--color-cafe-ink)]">{opt.title}</span>
                          <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-[var(--color-cafe-brand)]/12 text-[var(--color-cafe-brand)]">
                            {opt.badge}
                          </span>
                        </div>
                        <p className="text-[11px] text-[var(--color-cafe-muted)] mt-1 leading-relaxed">{opt.desc}</p>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="pt-4 border-t border-[var(--color-cafe-line)]/60 flex justify-end">
              <Button
                type="submit"
                disabled={isLoading}
                isLoading={isLoading}
                className="px-8 py-3.5 bg-[var(--color-cafe-brand)] hover:bg-[var(--color-cafe-brand-hover)] border-none text-white font-bold shadow-lg shadow-amber-900/15 transition-colors"
              >
                {paymentMethod === "VIET_QR"
                  ? "Đặt hàng & Hiện mã VietQR"
                  : "Đặt hàng ngay"}
              </Button>
            </div>
          </form>

          {/* Right Summary */}
          <div className="bg-white border border-amber-900/5 rounded-3xl p-6 sm:p-8 shadow-xl flex flex-col gap-6 sticky top-24">
            <h3 className="text-base font-bold text-slate-850 border-b border-amber-900/5 pb-4 uppercase tracking-wider">
              Sản phẩm đặt mua
            </h3>

            <div className="divide-y divide-amber-900/5 max-h-72 overflow-y-auto pr-1">
              {items.map((item) => (
                <div key={item.product.id} className="py-3 flex items-center justify-between text-sm gap-2">
                  <div className="flex-1 min-w-0">
                    <p className="font-bold text-slate-800 truncate">{item.product.name}</p>
                    <p className="text-slate-400 text-xs mt-0.5">
                      {item.quantity} x {formatCurrency(item.product.price)}
                    </p>
                  </div>
                  <span className="font-bold text-slate-800 flex-shrink-0">
                    {formatCurrency(item.product.price * item.quantity)}
                  </span>
                </div>
              ))}
            </div>

            <div className="border-t border-amber-900/5 pt-4 flex flex-col gap-2.5">
              <div className="flex justify-between text-sm text-slate-500">
                <span>Tạm tính</span>
                <span>{formatCurrency(subtotal)}</span>
              </div>

              {/* Khu vực giao hàng */}
              {shippingAddress.trim() && (
                <div className="flex justify-between text-sm text-slate-400">
                  <span className="flex items-center gap-1">
                    <Truck size={12} /> Khu vực
                  </span>
                  <span className="font-medium">{getZoneLabel(shippingZone)}</span>
                </div>
              )}

              {/* Phí vận chuyển */}
              <div className="flex justify-between text-sm">
                <span className="text-slate-500">Phí vận chuyển</span>
                {shippingFee === 0 ? (
                  <span className="text-emerald-600 font-bold flex items-center gap-1">
                    <Gift size={12} /> Miễn phí
                  </span>
                ) : (
                  <span className="font-semibold text-slate-700">{formatCurrency(shippingFee)}</span>
                )}
              </div>

              {/* Gợi ý mua thêm để free ship */}
              {shippingFee > 0 && remainForFreeShip > 0 && (
                <div className="text-[11px] text-amber-700 bg-amber-50 rounded-lg px-3 py-1.5 text-center font-medium">
                  Mua thêm <strong>{formatCurrency(remainForFreeShip)}</strong> để được miễn phí ship 🎉
                </div>
              )}

              <div className="flex justify-between text-base font-black text-slate-900 border-t border-amber-900/5 pt-3">
                <span>Tổng cộng</span>
                <span className="text-amber-800 text-lg font-black">{formatCurrency(grandTotal)}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
