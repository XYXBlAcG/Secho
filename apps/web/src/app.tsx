import { createBrowserRouter, Navigate, Outlet, RouterProvider } from "react-router";
import { LoadingDots } from "./components/loading-dots.tsx";
import { authClient } from "./lib/auth-client.ts";
import { CharactersPage } from "./pages/characters-page.tsx";
import { ChatRoute } from "./pages/chat-page.tsx";
import { LoginPage } from "./pages/login-page.tsx";

function RequireAuth() {
  const session = authClient.useSession();
  if (session.isPending) {
    return (
      <div className="flex h-dvh items-center justify-center text-muted">
        <LoadingDots />
      </div>
    );
  }
  if (!session.data) return <Navigate to="/login" replace />;
  return <Outlet />;
}

const router = createBrowserRouter([
  { path: "/login", element: <LoginPage /> },
  {
    element: <RequireAuth />,
    children: [
      { path: "/", element: <CharactersPage /> },
      { path: "/chat/:conversationId", element: <ChatRoute /> },
    ],
  },
  { path: "*", element: <Navigate to="/" replace /> },
]);

export function App() {
  return <RouterProvider router={router} />;
}
