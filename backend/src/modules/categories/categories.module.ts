import type { Context, Hono } from "hono";
import { StatusCodes } from "http-status-codes";
import type { ZodError } from "zod";

import type { AppConfig } from "../../config";
import { apiResponse } from "../../lib/response";
import type { AppEnv, FeatureModule } from "../../module";
import { createCategorySchema, updateCategorySchema } from "./categories.dto";
import { CategoryFlowError } from "./categories.types";
import type { CategoryErrorCode } from "./categories.types";
import type { CategoriesService } from "./categories.service";

export class CategoriesModule implements FeatureModule<AppEnv> {
  readonly name = "categories";

  constructor(
    private readonly createService: (config: AppConfig) => CategoriesService,
  ) {}

  register(app: Hono<AppEnv>): void {
    app.post("/categories", (c) => this.create(c));
    app.get("/categories", (c) => this.list(c));
    app.get("/categories/:id", (c) => this.findOne(c));
    app.patch("/categories/:id", (c) => this.update(c));
    app.delete("/categories/:id", (c) => this.remove(c));
  }

  private async create(c: Context<AppEnv>): Promise<Response> {
    const parsed = createCategorySchema.safeParse(
      await c.req.json().catch(() => undefined),
    );
    if (!parsed.success) {
      return this.validationError(c, parsed.error);
    }

    try {
      const category = await this.createService(c.get("config")).create(
        c.get("userId"),
        parsed.data,
      );
      return apiResponse(c, StatusCodes.CREATED, "Category created", {
        category,
      });
    } catch (err) {
      return this.handleError(c, err);
    }
  }

  private async list(c: Context<AppEnv>): Promise<Response> {
    const categories = await this.createService(c.get("config")).list(
      c.get("userId"),
    );

    return apiResponse(c, StatusCodes.OK, "Categories", { categories });
  }

  private async findOne(c: Context<AppEnv>): Promise<Response> {
    const category = await this.createService(c.get("config")).findOne(
      c.get("userId"),
      this.categoryId(c),
    );

    if (!category) {
      return this.flowErrorResponse(c, "category_not_found");
    }

    return apiResponse(c, StatusCodes.OK, "Category", { category });
  }

  private async update(c: Context<AppEnv>): Promise<Response> {
    const parsed = updateCategorySchema.safeParse(
      await c.req.json().catch(() => undefined),
    );
    if (!parsed.success) {
      return this.validationError(c, parsed.error);
    }

    try {
      const category = await this.createService(c.get("config")).update(
        c.get("userId"),
        this.categoryId(c),
        parsed.data,
      );
      return apiResponse(c, StatusCodes.OK, "Category updated", { category });
    } catch (err) {
      return this.handleError(c, err);
    }
  }

  private async remove(c: Context<AppEnv>): Promise<Response> {
    try {
      await this.createService(c.get("config")).remove(
        c.get("userId"),
        this.categoryId(c),
      );
      return apiResponse(c, StatusCodes.OK, "Category deleted", null);
    } catch (err) {
      return this.handleError(c, err);
    }
  }

  private categoryId(c: Context<AppEnv>): string {
    return c.req.param("id") ?? "";
  }

  private validationError(c: Context<AppEnv>, error: ZodError): Response {
    return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
      issues: error.issues.map((issue) => ({
        path: issue.path,
        code: issue.code,
        message: issue.message,
      })),
    });
  }

  private handleError(c: Context<AppEnv>, err: unknown): Response {
    if (err instanceof CategoryFlowError) {
      return this.flowErrorResponse(c, err.code);
    }

    throw err;
  }

  private flowErrorResponse(
    c: Context<AppEnv>,
    code: CategoryErrorCode,
  ): Response {
    switch (code) {
      case "category_not_found":
        return apiResponse(
          c,
          StatusCodes.NOT_FOUND,
          "Category not found",
          { reason: code },
        );
      case "category_name_taken":
        return apiResponse(
          c,
          StatusCodes.CONFLICT,
          "Category name already exists",
          { reason: code },
        );
      case "category_in_use":
        return apiResponse(
          c,
          StatusCodes.CONFLICT,
          "Category is in use",
          { reason: code },
        );
    }
  }
}
