import { SESSION_COOKIE_NAME } from "../constants/auth.constants";
import { APP_VERSION } from "../constants/app.constants";
import type { ScalarDocument } from "./docs.types";
import { authDocs } from "./auth.docs";
import { balancesDocs } from "./balances.docs";
import { cashflowDocs } from "./cashflow.docs";
import { categoriesDocs } from "./categories.docs";
import { gmailDocs } from "./gmail.docs";
import { incomeSchedulesDocs } from "./income-schedules.docs";
import { systemDocs } from "./system.docs";
import { transactionsDocs } from "./transactions.docs";
import { reportsDocs } from "./reports.docs";
import { timezonesDocs } from "./timezones.docs";

export const OPENAPI_DOCUMENT = {
  openapi: "3.1.0",
  info: {
    title: "K.A.S API",
    version: APP_VERSION,
  },
  tags: [
    systemDocs.tag,
    authDocs.tag,
    balancesDocs.tag,
    cashflowDocs.tag,
    gmailDocs.tag,
    incomeSchedulesDocs.tag,
    categoriesDocs.tag,
    transactionsDocs.tag,
    reportsDocs.tag,
    timezonesDocs.tag,
  ],
  paths: {
    ...systemDocs.paths,
    ...authDocs.paths,
    ...balancesDocs.paths,
    ...cashflowDocs.paths,
    ...gmailDocs.paths,
    ...incomeSchedulesDocs.paths,
    ...categoriesDocs.paths,
    ...transactionsDocs.paths,
    ...reportsDocs.paths,
    ...timezonesDocs.paths,
  },
  components: {
    securitySchemes: {
      cookieAuth: {
        type: "apiKey",
        in: "cookie",
        name: SESSION_COOKIE_NAME,
        description:
          "HttpOnly session cookie. Standard authenticated requests during the final 15 minutes before expiry slide the session forward one hour and return Set-Cookie with the same token and Max-Age=3600. Stay-logged-in sessions use Max-Age=2592000, expire after 30 days of inactivity, and renew after each day of activity. Logout revokes without renewal.",
      },
    },
  },
} satisfies ScalarDocument;
