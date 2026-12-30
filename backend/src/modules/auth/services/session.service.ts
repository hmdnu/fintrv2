import { and, eq, gt, lte } from "drizzle-orm";
import { createDatabase } from "../../../../database/client";
import { sessions } from "../../../../database/schema/sessions.schema";
import { users } from "../../../../database/schema/users.schema";
import type { AuthBindings } from "../../../types/app-env.types";
import {
  SESSION_RENEWAL_WINDOW_MS,
  SESSION_TTL_MS,
  STAY_LOGGED_IN_RENEWAL_INTERVAL_MS,
  STAY_LOGGED_IN_TTL_MS,
} from "../../../constants/auth.constants";
import {
  randomBase64Url,
  sha256Hex,
  type PublicUser,
} from "../../../libs/auth.lib";
import { isoFromEpoch } from "../../../libs/time.lib";

export interface AuthenticateSessionOptions {
  readonly renew?: boolean;
}

export interface AuthenticatedSession {
  readonly user: PublicUser;
  readonly renewed: boolean;
  readonly stayLoggedIn: boolean;
}

interface SessionLookup {
  readonly user: PublicUser;
  readonly expiresAt: string;
  readonly stayLoggedIn: boolean;
}

export class SessionService {
  constructor(
    private readonly createDb: typeof createDatabase,
    private readonly now: () => number = Date.now,
  ) {}

  private db(bindings: AuthBindings) {
    return this.createDb(bindings.DB);
  }

  async deleteExpired(bindings: AuthBindings): Promise<void> {
    await this.db(bindings)
      .delete(sessions)
      .where(lte(sessions.expiresAt, isoFromEpoch(this.now())));
  }

  async create(
    bindings: AuthBindings,
    userId: string,
    options: { stayLoggedIn: boolean },
  ): Promise<{ token: string }> {
    const token = randomBase64Url();
    const tokenHash = await sha256Hex(token);
    const now = this.now();
    const ttl = options.stayLoggedIn
      ? STAY_LOGGED_IN_TTL_MS
      : SESSION_TTL_MS;
    await this.db(bindings).insert(sessions).values({
      tokenHash,
      userId,
      expiresAt: isoFromEpoch(now + ttl),
      stayLoggedIn: options.stayLoggedIn,
      createdAt: isoFromEpoch(now),
    });
    return { token };
  }

  private async findValidSession(
    bindings: AuthBindings,
    tokenHash: string,
    nowEpochMs: number,
  ): Promise<SessionLookup | null> {
    const rows = await this.db(bindings)
      .select({
        id: users.id,
        email: users.email,
        timezone: users.timezone,
        expiresAt: sessions.expiresAt,
        stayLoggedIn: sessions.stayLoggedIn,
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(
        and(
          eq(sessions.tokenHash, tokenHash),
          gt(sessions.expiresAt, isoFromEpoch(nowEpochMs)),
        ),
      )
      .limit(1);

    const row = rows[0];
    if (!row) {
      return null;
    }
    return {
      user: { id: row.id, email: row.email, timezone: row.timezone },
      expiresAt: row.expiresAt,
      stayLoggedIn: row.stayLoggedIn,
    };
  }

  async authenticate(
    bindings: AuthBindings,
    token: string,
    options: AuthenticateSessionOptions = {},
  ): Promise<AuthenticatedSession | null> {
    const tokenHash = await sha256Hex(token);
    const now = this.now();
    const current = await this.findValidSession(bindings, tokenHash, now);
    if (!current) {
      return null;
    }

    const ttl = current.stayLoggedIn
      ? STAY_LOGGED_IN_TTL_MS
      : SESSION_TTL_MS;
    const renewalWindow = current.stayLoggedIn
      ? STAY_LOGGED_IN_TTL_MS - STAY_LOGGED_IN_RENEWAL_INTERVAL_MS
      : SESSION_RENEWAL_WINDOW_MS;

    if (
      options.renew === false ||
      Date.parse(current.expiresAt) - now > renewalWindow
    ) {
      return {
        user: current.user,
        renewed: false,
        stayLoggedIn: current.stayLoggedIn,
      };
    }

    const renewedExpiresAt = isoFromEpoch(
      Math.max(now + ttl, Date.parse(current.expiresAt)),
    );
    const rows = await this.db(bindings)
      .update(sessions)
      .set({ expiresAt: renewedExpiresAt })
      .where(
        and(
          eq(sessions.tokenHash, tokenHash),
          eq(sessions.expiresAt, current.expiresAt),
          gt(sessions.expiresAt, isoFromEpoch(now)),
          lte(sessions.expiresAt, isoFromEpoch(now + renewalWindow)),
        ),
      )
      .returning({ expiresAt: sessions.expiresAt });

    if (rows[0]) {
      return {
        user: current.user,
        renewed: true,
        stayLoggedIn: current.stayLoggedIn,
      };
    }

    const latest = await this.findValidSession(
      bindings,
      tokenHash,
      this.now(),
    );
    if (!latest) {
      return null;
    }
    return {
      user: latest.user,
      renewed: false,
      stayLoggedIn: latest.stayLoggedIn,
    };
  }

  async revoke(bindings: AuthBindings, token: string): Promise<void> {
    const tokenHash = await sha256Hex(token);
    await this.db(bindings)
      .delete(sessions)
      .where(eq(sessions.tokenHash, tokenHash));
  }
}
