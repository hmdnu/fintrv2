import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  Outlet,
} from "@tanstack/react-router";
import {
  RouteError,
  RouteNotFound,
  RoutePending,
} from "@/app/route-state";
import { ProtectedLayout } from "@/features/auth/components/protected-layout";
import {
  validateAnalyticsSearch,
  validateCategoriesSearch,
  validateDashboardSearch,
  validateTransactionsSearch,
} from "@/app/filter-search";

const rootRoute = createRootRoute({ component: Outlet });

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  validateSearch: (search: Record<string, unknown>): { returnTo?: string } => ({
    returnTo: typeof search.returnTo === "string" ? search.returnTo : undefined,
  }),
  component: lazyRouteComponent(
    () => import("@/features/auth/components/login-page"),
    "default",
  ),
});

const callbackRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/auth/callback",
  validateSearch: (search: Record<string, unknown>): { error?: string } => ({
    error: typeof search.error === "string" ? search.error : undefined,
  }),
  component: lazyRouteComponent(
    () => import("@/features/auth/components/auth-callback-page"),
    "default",
  ),
});

const authenticatedRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "authenticated",
  component: ProtectedLayout,
});

const dashboardRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: "/",
  validateSearch: validateDashboardSearch,
  component: lazyRouteComponent(
    () => import("@/features/dashboard/components/dashboard-page"),
    "default",
  ),
});

const transactionsRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: "/transactions",
  validateSearch: validateTransactionsSearch,
  component: lazyRouteComponent(
    () => import("@/features/transactions/components/transactions-page"),
    "default",
  ),
});

const categoriesRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: "/categories",
  validateSearch: validateCategoriesSearch,
  component: lazyRouteComponent(
    () => import("@/features/categories/components/categories-page"),
    "default",
  ),
});

const incomeSchedulesRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: "/income-schedules",
  component: lazyRouteComponent(
    () => import("@/features/income-schedules/components/income-schedules-page"),
    "default",
  ),
});

const analyticsRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: "/analytics",
  validateSearch: validateAnalyticsSearch,
  component: lazyRouteComponent(
    () => import("@/features/analytics/components/analytics-page"),
    "default",
  ),
});

const settingsRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: "/settings",
  component: lazyRouteComponent(
    () => import("@/features/settings/components/settings-page"),
    "default",
  ),
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  callbackRoute,
  authenticatedRoute.addChildren([
    dashboardRoute,
    transactionsRoute,
    categoriesRoute,
    incomeSchedulesRoute,
    analyticsRoute,
    settingsRoute,
  ]),
]);

export const router = createRouter({
  routeTree,
  defaultPendingComponent: RoutePending,
  defaultErrorComponent: RouteError,
  defaultNotFoundComponent: RouteNotFound,
  defaultPreload: false,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
