import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { api, setAuthToken } from "../lib/api";
import {
  auth,
  signOutFirebase,
  subscribeToFirebaseAuth,
  upsertFirestoreUserProfile,
} from "../lib/firebase";

export interface AuthUser {
  id: number;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  house?: string;
  street?: string;
  landmark?: string;
  city?: string;
  state?: string;
  pincode?: string;
  country?: string;
  role: "customer" | "admin";
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  setUser: (u: AuthUser | null) => void;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

/**
 * Auth state is derived from the Express session (cookie/Bearer) AND synced
 * with the active Firebase Google account so sessions survive server restarts.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  async function refresh(): Promise<void> {
    try {
      const me = await api.get<never>("/me");
      if (me.logged_in) {
        try {
          const profile = await api.get<AuthUser>("/profile");
          setUser(profile.data as AuthUser);
          return;
        } catch {
          // Backend memory store may have restarted; fall through to Firebase sync if present.
        }
      }

      const fbUser = auth.currentUser;
      if (fbUser) {
        try {
          const idToken = await fbUser.getIdToken();
          await api.post("/auth/google", { idToken });
          const profile = await api.get<AuthUser>("/profile");
          setUser(profile.data as AuthUser);
          void upsertFirestoreUserProfile().catch(() => undefined);
          return;
        } catch {
          // Fall back cleanly if sync fails
        }
      }

      if (me.logged_in) {
        setUser({
          id: Number(me.user_id),
          email: String(me.email),
          role: me.role === "admin" ? "admin" : "customer",
          first_name: "",
          last_name: "",
          phone: "",
        });
      } else {
        setAuthToken(null);
        setUser(null);
      }
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }

  async function logout(): Promise<void> {
    setAuthToken(null);
    await signOutFirebase();
    await api.post("/auth/logout").catch(() => undefined);
    setUser(null);
  }

  useEffect(() => {
    void refresh();
    const unsub = subscribeToFirebaseAuth((fbUser) => {
      if (fbUser) {
        void refresh();
      }
    });
    return unsub;
  }, []);

  const value = useMemo(
    () => ({ user, loading, setUser, refresh, logout }),
    [user, loading],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
