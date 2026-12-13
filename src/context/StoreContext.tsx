import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import {
  saveOrderToGoogleAccount,
  upsertFirestoreUserProfile,
} from "../lib/firebase";
import { showToast } from "../lib/toast";
import { loadRazorpayCheckout, type RazorpayOrderInfo } from "../lib/razorpay";
import { useAuth } from "./AuthContext";
import { AuthModal } from "../components/storefront/AuthModal";
import {
  ShippingAddressModal,
  type ShippingAddressForm,
} from "../components/storefront/ShippingAddressModal";

export interface Product {
  id: number;
  name: string;
  meta: string;
  description: string;
  price: number;
  filters: string;
  img: string;
  stock: number;
  sort_order?: number;
}

export interface CartItem {
  id: number;
  name: string;
  price: number;
  img: string;
  quantity: number;
}

export interface Category {
  id: number;
  slug: string;
  label: string;
  sort_order: number;
}

const DEFAULT_CATEGORIES: Category[] = [
  { id: 1, slug: "featured", label: "Featured", sort_order: 1 },
  { id: 2, slug: "cherry", label: "Tops", sort_order: 2 },
  { id: 3, slug: "sage", label: "Bottoms", sort_order: 3 },
  { id: 4, slug: "dust", label: "Add Ons", sort_order: 4 },
];

interface PendingCheckout {
  productId?: number;
  size: string;
}

interface StoreContextValue {
  products: Product[];
  productsError: boolean;
  categories: Category[];
  cart: CartItem[];
  favorites: Product[];
  favoriteIds: Set<number>;
  cartCount: number;
  favCount: number;
  addToCart: (productId: number, size: string) => void;
  updateCartQuantity: (productId: number, quantity: number) => void;
  removeFromCart: (productId: number) => void;
  toggleFavorite: (productId: number) => void;
  /** Start checkout (collects shipping address, then places order / opens Razorpay). */
  checkout: (productId?: number, size?: string) => void;
  refreshProducts: () => Promise<void>;
  refreshCategories: () => Promise<void>;
  refreshCart: () => Promise<void>;
  refreshFavorites: () => Promise<void>;
  // Auth modal control shared across the storefront.
  authModalOpen: boolean;
  openAuthModal: (afterLogin?: () => void) => void;
  closeAuthModal: () => void;
  completeAuthModal: () => void;
}

const PRODUCTS_CACHE_KEY = "tb_cache_products_v1";
const CATEGORIES_CACHE_KEY = "tb_cache_categories_v1";

function readCachedList<T>(key: string): T[] | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : null;
  } catch {
    return null;
  }
}

function writeCachedList<T>(key: string, items: T[]): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

const StoreContext = createContext<StoreContextValue | undefined>(undefined);

export function StoreProvider({ children }: { children: ReactNode }) {
  const { user, refresh: refreshAuth } = useAuth();
  const navigate = useNavigate();
  const [products, setProducts] = useState<Product[]>(
    () => readCachedList<Product>(PRODUCTS_CACHE_KEY) ?? [],
  );
  const [productsError, setProductsError] = useState(false);
  const [categories, setCategories] = useState<Category[]>(
    () => readCachedList<Category>(CATEGORIES_CACHE_KEY) ?? DEFAULT_CATEGORIES,
  );
  const [cart, setCart] = useState<CartItem[]>([]);
  const [favorites, setFavorites] = useState<Product[]>([]);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [pendingCheckout, setPendingCheckout] =
    useState<PendingCheckout | null>(null);
  const [placingOrder, setPlacingOrder] = useState(false);
  const afterLoginRef = useRef<(() => void) | null>(null);

  // ── Products & Categories (public) ──────────────────────────────────────
  const refreshProducts = useCallback(async () => {
    try {
      const r = await api.get<Product[]>("/products");
      const list = (r.data as Product[]) ?? [];
      setProducts(list);
      writeCachedList(PRODUCTS_CACHE_KEY, list);
      setProductsError(false);
    } catch {
      setProducts((prev) => {
        if (prev.length === 0) setProductsError(true);
        return prev;
      });
    }
  }, []);

  const refreshCategories = useCallback(async () => {
    try {
      const r = await api.get<Category[]>("/categories");
      const list = (r.data as Category[]) ?? [];
      setCategories(list);
      writeCachedList(CATEGORIES_CACHE_KEY, list);
    } catch {
      // Keep current/default categories if endpoint fails
    }
  }, []);

  useEffect(() => {
    void refreshProducts();
    void refreshCategories();
  }, [refreshProducts, refreshCategories]);

  // ── Cart & favorites follow the auth state ─────────────────────────────
  const refreshCart = useCallback(async () => {
    if (!user) {
      setCart([]);
      return;
    }
    try {
      const r = await api.get<CartItem[]>("/cart");
      setCart((r.data as CartItem[]) ?? []);
    } catch {
      setCart([]);
    }
  }, [user]);

  const refreshFavorites = useCallback(async () => {
    if (!user) {
      setFavorites([]);
      return;
    }
    try {
      const r = await api.get<Product[]>("/favorites");
      setFavorites((r.data as Product[]) ?? []);
    } catch {
      setFavorites([]);
    }
  }, [user]);

  useEffect(() => {
    void refreshCart();
    void refreshFavorites();
  }, [refreshCart, refreshFavorites]);

  // ── Auth modal ──────────────────────────────────────────────────────────
  const openAuthModal = useCallback((afterLogin?: () => void) => {
    afterLoginRef.current = afterLogin ?? null;
    setAuthModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    afterLoginRef.current = null;
    setAuthModalOpen(false);
  }, []);

  const completeAuthModal = useCallback(() => {
    setAuthModalOpen(false);
  }, []);

  const requireLogin = useCallback(
    (action: () => void): boolean => {
      if (user) {
        action();
        return true;
      }
      showToast("Please sign in with Google to continue.", "error");
      openAuthModal(action);
      return false;
    },
    [user, openAuthModal],
  );

  // ── Mutations ─────────────────────────────────────────────────────────────
  const addToCart = useCallback(
    (productId: number, size: string) => {
      requireLogin(async () => {
        try {
          await api.post("/cart/add", {
            product_id: productId,
            size,
          });
          showToast("Added to cart.", "success");
          await refreshCart();
        } catch (e) {
          showToast((e as Error).message, "error");
        }
      });
    },
    [requireLogin, refreshCart],
  );

  const updateCartQuantity = useCallback(
    async (productId: number, quantity: number) => {
      const nextQty = Math.max(0, Math.min(99, Math.trunc(quantity)));
      setCart((prev) =>
        nextQty <= 0
          ? prev.filter((item) => item.id !== productId)
          : prev.map((item) =>
              item.id === productId ? { ...item, quantity: nextQty } : item,
            ),
      );
      try {
        await api.post("/cart/update", {
          product_id: productId,
          quantity: nextQty,
        });
        await refreshCart();
      } catch (e) {
        await refreshCart();
        showToast((e as Error).message, "error");
      }
    },
    [refreshCart],
  );

  const removeFromCart = useCallback(
    async (productId: number) => {
      try {
        await api.post("/cart/remove", { product_id: productId });
        await refreshCart();
      } catch (e) {
        showToast((e as Error).message, "error");
      }
    },
    [refreshCart],
  );

  const toggleFavorite = useCallback(
    (productId: number) => {
      requireLogin(async () => {
        try {
          const r = await api.post<{ action: string }>("/favorites/toggle", {
            product_id: productId,
          });
          const product = products.find((p) => p.id === productId);
          const name = product?.name ?? "Item";
          showToast(
            (r as any).action === "added"
              ? `Added ${name} to Favourites.`
              : `Removed ${name} from Favourites.`,
            "success",
          );
          await refreshFavorites();
        } catch (e) {
          showToast((e as Error).message, "error");
        }
      });
    },
    [requireLogin, refreshFavorites, products],
  );

  // ── Checkout (Shipping Address -> Order / Razorpay) ──────────────────────
  const checkout = useCallback(
    (productId?: number, size: string = "XS") => {
      requireLogin(() => {
        if (!productId && cart.length === 0) {
          showToast("Your cart is empty.", "error");
          return;
        }
        setPendingCheckout({ productId, size });
      });
    },
    [requireLogin, cart.length],
  );

  const confirmCheckoutWithAddress = useCallback(
    async (address: ShippingAddressForm) => {
      if (!pendingCheckout || !user) return;
      setPlacingOrder(true);
      try {
        // Save customer address to profile for convenience on future orders.
        const nameParts = address.recipient_name.split(/\s+/).filter(Boolean);
        const firstName = nameParts[0] || user.first_name || "Client";
        const lastName =
          nameParts.slice(1).join(" ") || user.last_name || "Patron";

        await api
          .post("/profile/update", {
            first_name: firstName,
            last_name: lastName,
            email: user.email,
            phone: address.phone,
            house: address.house,
            street: address.street,
            landmark: address.landmark,
            city: address.city,
            state: address.state,
            pincode: address.pincode,
            country: address.country || "India",
            new_password: "",
            confirm_password: "",
          })
          .catch(() => undefined);

        const ok = await loadRazorpayCheckout();
        if (!ok) {
          showToast(
            "Could not load Razorpay payment gateway. Please check your connection or ad blocker.",
            "error",
          );
          return;
        }

        const body: Record<string, unknown> = {
          size: pendingCheckout.size,
          shipping_address: address,
        };
        if (pendingCheckout.productId) {
          body.product_id = pendingCheckout.productId;
        }

        const order = (await api.post<RazorpayOrderInfo>(
          "/orders",
          body,
        )) as unknown as RazorpayOrderInfo;

        if (!order.key_id || !order.order_id) {
          showToast("Razorpay checkout session could not be created.", "error");
          return;
        }

        const statePin = [address.state, address.pincode]
          .filter(Boolean)
          .join(" - ");
        const fallbackAddressText = [
          address.house,
          address.street,
          address.landmark,
          address.city,
          statePin,
          address.country || "India",
        ]
          .filter(Boolean)
          .join(", ");

        const persistOrderOnGoogleAccount = async (
          verifiedDbOrderId?: number,
        ) => {
          const lineItems = (
            order.items && order.items.length > 0
              ? order.items
              : pendingCheckout.productId
                ? [
                    {
                      product_id: pendingCheckout.productId,
                      product_name: order.name,
                      size: pendingCheckout.size,
                      unit_price: Math.round(order.amount / 100),
                      quantity: 1,
                    },
                  ]
                : cart.map((c) => ({
                    product_id: c.id,
                    product_name: c.name,
                    size: pendingCheckout.size,
                    unit_price: c.price,
                    quantity: c.quantity || 1,
                  }))
          ).map((it) => {
            const match = products.find((p) => p.id === it.product_id);
            return { ...it, img: match?.img ?? "" };
          });

          await upsertFirestoreUserProfile({
            email: user.email,
            firstName,
            lastName,
            phone: address.phone,
            house: address.house,
            street: address.street,
            landmark: address.landmark,
            city: address.city,
            state: address.state,
            pincode: address.pincode,
            country: address.country || "India",
          }).catch(() => undefined);

          await saveOrderToGoogleAccount({
            backendOrderId:
              verifiedDbOrderId ??
              order.db_order_id ??
              Math.floor(Date.now() / 1000),
            razorpayOrderId: order.order_id,
            clientEmail: user.email,
            clientName: address.recipient_name,
            clientPhone: address.phone,
            shippingAddress: order.shipping_address_text || fallbackAddressText,
            amountPaise: order.amount,
            status: "paid",
            dispatchStatus: "pending",
            items: lineItems,
          }).catch(() => undefined);
        };

        const checkoutSnapshot = { ...pendingCheckout };
        setPendingCheckout(null);

        const rzp = new (window as any).Razorpay({
          key: order.key_id,
          amount: order.amount,
          currency: order.currency,
          name: "Tanesha Baxi",
          description: order.name,
          order_id: order.order_id,
          prefill: {
            name: address.recipient_name,
            email: user.email,
            contact: address.phone,
          },
          theme: { color: "#d8b55b" },
          handler: async (resp: any) => {
            try {
              const verified = (await api.post("/payments/verify", {
                razorpay_order_id: resp.razorpay_order_id,
                razorpay_payment_id: resp.razorpay_payment_id,
                razorpay_signature: resp.razorpay_signature,
                product_id: checkoutSnapshot.productId,
                size: checkoutSnapshot.size,
                shipping_address: address,
              })) as { db_order_id?: number };

              await persistOrderOnGoogleAccount(verified.db_order_id);
              showToast("Payment successful! Your order is placed.", "success");
              await Promise.all([
                refreshCart(),
                refreshProducts(),
                refreshAuth(),
              ]);
              navigate("/orders");
            } catch (e) {
              showToast(
                (e as Error).message || "Payment verification failed.",
                "error",
              );
            }
          },
          modal: {
            ondismiss: () =>
              showToast("Payment cancelled — no order was placed.", "error"),
          },
        });
        rzp.on?.("payment.failed", (resp: any) => {
          showToast(
            resp?.error?.description || "Payment failed — no order was placed.",
            "error",
          );
        });
        rzp.open();
      } catch (e) {
        showToast((e as Error).message || "Checkout failed.", "error");
      } finally {
        setPlacingOrder(false);
      }
    },
    [
      pendingCheckout,
      user,
      cart,
      products,
      refreshCart,
      refreshProducts,
      refreshAuth,
      navigate,
    ],
  );

  const checkoutSummary = useMemo(() => {
    if (!pendingCheckout) return { label: "", total: 0 };
    if (pendingCheckout.productId) {
      const prod = products.find((p) => p.id === pendingCheckout.productId);
      return {
        label: prod
          ? `${prod.name} · Size ${pendingCheckout.size}`
          : `Selected Piece · Size ${pendingCheckout.size}`,
        total: prod?.price ?? 0,
      };
    }
    const count = cart.reduce((s, i) => s + (i.quantity || 1), 0);
    const total = cart.reduce((s, i) => s + i.price * (i.quantity || 1), 0);
    return {
      label: `${count} ${count === 1 ? "Piece" : "Pieces"} from Cart`,
      total,
    };
  }, [pendingCheckout, products, cart]);

  const favoriteIds = useMemo(
    () => new Set(favorites.map((f) => f.id)),
    [favorites],
  );
  const cartCount = useMemo(
    () => cart.reduce((s, i) => s + (i.quantity || 1), 0),
    [cart],
  );

  // When a login completes while a pending action is queued, run it.
  useEffect(() => {
    if (user && afterLoginRef.current) {
      const fn = afterLoginRef.current;
      afterLoginRef.current = null;
      fn();
    }
  }, [user]);

  const value: StoreContextValue = {
    products,
    productsError,
    categories,
    cart,
    favorites,
    favoriteIds,
    cartCount,
    favCount: favorites.length,
    addToCart,
    updateCartQuantity,
    removeFromCart,
    toggleFavorite,
    checkout,
    refreshProducts,
    refreshCategories,
    refreshCart,
    refreshFavorites,
    authModalOpen,
    openAuthModal,
    closeAuthModal,
    completeAuthModal,
  };

  // Expose refreshAuth for the auth modal's success handler.
  (value as any).refreshAuth = refreshAuth;

  return (
    <StoreContext.Provider value={value}>
      {children}
      <AuthModal />
      <ShippingAddressModal
        open={Boolean(pendingCheckout)}
        itemSummary={checkoutSummary.label}
        totalRupees={checkoutSummary.total}
        submitting={placingOrder}
        onClose={() => {
          if (!placingOrder) setPendingCheckout(null);
        }}
        onConfirm={confirmCheckoutWithAddress}
      />
    </StoreContext.Provider>
  );
}

export function useStore(): StoreContextValue & {
  refreshAuth: () => Promise<void>;
} {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error("useStore must be used within StoreProvider");
  return ctx as StoreContextValue & { refreshAuth: () => Promise<void> };
}
