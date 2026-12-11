import { lazy, Suspense } from "react";
import { Routes, Route } from "react-router-dom";
import { Home } from "./pages/Home";

const Product = lazy(() =>
  import("./pages/Product").then((m) => ({ default: m.Product })),
);
const Profile = lazy(() =>
  import("./pages/Profile").then((m) => ({ default: m.Profile })),
);
const AdminDashboard = lazy(() =>
  import("./pages/admin/Dashboard").then((m) => ({
    default: m.AdminDashboard,
  })),
);
const Inventory = lazy(() =>
  import("./pages/admin/Inventory").then((m) => ({ default: m.Inventory })),
);
const Clients = lazy(() =>
  import("./pages/admin/Clients").then((m) => ({ default: m.Clients })),
);
const NotFound = lazy(() =>
  import("./pages/NotFound").then((m) => ({ default: m.NotFound })),
);
const Orders = lazy(() =>
  import("./pages/Orders").then((m) => ({ default: m.Orders })),
);
const About = lazy(() =>
  import("./pages/About").then((m) => ({ default: m.About })),
);

export function App() {
  return (
    <Suspense fallback={null}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/about" element={<About />} />
        <Route path="/product" element={<Product />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/admin" element={<AdminDashboard />} />
        <Route path="/inventory" element={<Inventory />} />
        <Route path="/clients" element={<Clients />} />
        <Route path="/orders" element={<Orders />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );
}
