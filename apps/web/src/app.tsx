import { createBrowserRouter, Navigate, Outlet, RouterProvider } from "react-router";
import { LoadingDots } from "./components/loading-dots.tsx";
import { authClient } from "./lib/auth-client.ts";
import { CharactersPage } from "./pages/characters-page.tsx";
import { ChatRoute } from "./pages/chat-page.tsx";
import { ConversationsPage } from "./pages/conversations-page.tsx";
import { LoginPage } from "./pages/login-page.tsx";
import { EvalRoute } from "./pages/eval-page.tsx";
import { MemoryRoute } from "./pages/memory-page.tsx";
import { PersonaRoute } from "./pages/persona-page.tsx";
import { SettingsPage } from "./pages/settings-page.tsx";
import { StudioRoute } from "./pages/studio-page.tsx";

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
      { path: "/conversations", element: <ConversationsPage /> },
      { path: "/settings", element: <SettingsPage /> },
      { path: "/studio/:characterId", element: <StudioRoute /> },
      { path: "/memory/:characterId", element: <MemoryRoute /> },
      { path: "/persona/:characterId", element: <PersonaRoute /> },
      { path: "/chat/:conversationId", element: <ChatRoute /> },
      { path: "/eval", element: <EvalRoute /> },
      { path: "/eval/:runId", element: <EvalRoute /> },
    ],
  },
  { path: "*", element: <Navigate to="/" replace /> },
]);

export function App() {
  return <RouterProvider router={router} />;
}
