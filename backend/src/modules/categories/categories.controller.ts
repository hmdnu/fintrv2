import type { Context } from "hono";
import { StatusCodes } from "http-status-codes";
import type { AppEnv } from "../../types/app-env.types";
import { apiResponse } from "../../libs/response.lib";
import { logRequestError } from "../../libs/request-log.lib";
import {
  categoryParamsSchema,
  createCategorySchema,
  createMerchantRuleSchema,
  listCategoriesQuerySchema,
  merchantRuleParamsSchema,
  updateCategorySchema,
  updateMerchantRuleSchema,
} from "./categories.dto";
import { CategoryError, type CategoriesService } from "./categories.service";

export class CategoriesController {
  constructor(private readonly service: CategoriesService) {}

  private errorResponse(c: Context<AppEnv>, error: unknown): Response {
    if (!(error instanceof CategoryError)) {
      throw error;
    }
    logRequestError(c, error);
    if (error.code === "category_not_found") {
      return apiResponse(c, StatusCodes.NOT_FOUND, "Category not found", {
        reason: "category_not_found",
      });
    }
    if (error.code === "category_name_taken") {
      return apiResponse(
        c,
        StatusCodes.CONFLICT,
        "Category name already exists",
        { reason: "category_name_taken" },
      );
    }
    if (error.code === "merchant_rule_not_found") {
      return apiResponse(c, StatusCodes.NOT_FOUND, "Merchant rule not found", {
        reason: "merchant_rule_not_found",
      });
    }
    if (error.code === "merchant_rule_income") {
      return apiResponse(
        c,
        StatusCodes.CONFLICT,
        "Merchant rules are only available for expense categories",
        { reason: "merchant_rule_income" },
      );
    }
    if (error.code === "merchant_rule_taken") {
      return apiResponse(
        c,
        StatusCodes.CONFLICT,
        "Merchant rule already exists",
        { reason: "merchant_rule_taken" },
      );
    }
    return apiResponse(c, StatusCodes.CONFLICT, "Category is in use", {
      reason: "category_in_use",
    });
  }

  async create(c: Context<AppEnv>): Promise<Response> {
    const body = await c.req.json().catch(() => undefined);
    const parsed = createCategorySchema.safeParse(body);
    if (!parsed.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsed.error.issues,
      });
    }

    try {
      const category = await this.service.create(
        c.env,
        c.get("user").id,
        parsed.data,
      );
      return apiResponse(c, StatusCodes.CREATED, "Category created", {
        category,
      });
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async list(c: Context<AppEnv>): Promise<Response> {
    const parsed = listCategoriesQuerySchema.safeParse(c.req.query());
    if (!parsed.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsed.error.issues,
      });
    }

    try {
      const categories = await this.service.list(
        c.env,
        c.get("user").id,
        parsed.data,
      );
      return apiResponse(c, StatusCodes.OK, "Categories", { categories });
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async findOne(c: Context<AppEnv>): Promise<Response> {
    const parsed = categoryParamsSchema.safeParse(c.req.param());
    if (!parsed.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsed.error.issues,
      });
    }

    try {
      const category = await this.service.findOne(
        c.env,
        c.get("user").id,
        parsed.data.id,
      );
      if (!category) {
        return apiResponse(c, StatusCodes.NOT_FOUND, "Category not found", {
          reason: "category_not_found",
        });
      }
      return apiResponse(c, StatusCodes.OK, "Category", { category });
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async update(c: Context<AppEnv>): Promise<Response> {
    const parsedParams = categoryParamsSchema.safeParse(c.req.param());
    if (!parsedParams.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsedParams.error.issues,
      });
    }

    const body = await c.req.json().catch(() => undefined);
    const parsedBody = updateCategorySchema.safeParse(body);
    if (!parsedBody.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsedBody.error.issues,
      });
    }

    try {
      const category = await this.service.update(
        c.env,
        c.get("user").id,
        parsedParams.data.id,
        parsedBody.data,
      );
      return apiResponse(c, StatusCodes.OK, "Category updated", { category });
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async remove(c: Context<AppEnv>): Promise<Response> {
    const parsed = categoryParamsSchema.safeParse(c.req.param());
    if (!parsed.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsed.error.issues,
      });
    }

    try {
      await this.service.remove(c.env, c.get("user").id, parsed.data.id);
      return apiResponse(c, StatusCodes.OK, "Category deleted", null);
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async listMerchantRules(c: Context<AppEnv>): Promise<Response> {
    const parsed = categoryParamsSchema.safeParse(c.req.param());
    if (!parsed.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsed.error.issues,
      });
    }

    try {
      const merchantRules = await this.service.listMerchantRules(
        c.env,
        c.get("user").id,
        parsed.data.id,
      );
      return apiResponse(c, StatusCodes.OK, "Merchant rules", {
        merchantRules,
      });
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async createMerchantRule(c: Context<AppEnv>): Promise<Response> {
    const parsedParams = categoryParamsSchema.safeParse(c.req.param());
    if (!parsedParams.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsedParams.error.issues,
      });
    }
    const body = await c.req.json().catch(() => undefined);
    const parsedBody = createMerchantRuleSchema.safeParse(body);
    if (!parsedBody.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsedBody.error.issues,
      });
    }

    try {
      const merchantRule = await this.service.createMerchantRule(
        c.env,
        c.get("user").id,
        parsedParams.data.id,
        parsedBody.data,
      );
      return apiResponse(
        c,
        StatusCodes.CREATED,
        "Merchant rule created",
        { merchantRule },
      );
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async updateMerchantRule(c: Context<AppEnv>): Promise<Response> {
    const parsedParams = merchantRuleParamsSchema.safeParse(c.req.param());
    if (!parsedParams.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsedParams.error.issues,
      });
    }
    const body = await c.req.json().catch(() => undefined);
    const parsedBody = updateMerchantRuleSchema.safeParse(body);
    if (!parsedBody.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsedBody.error.issues,
      });
    }

    try {
      const merchantRule = await this.service.updateMerchantRule(
        c.env,
        c.get("user").id,
        parsedParams.data.id,
        parsedParams.data.ruleId,
        parsedBody.data,
      );
      return apiResponse(c, StatusCodes.OK, "Merchant rule updated", {
        merchantRule,
      });
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }

  async deleteMerchantRule(c: Context<AppEnv>): Promise<Response> {
    const parsed = merchantRuleParamsSchema.safeParse(c.req.param());
    if (!parsed.success) {
      return apiResponse(c, StatusCodes.BAD_REQUEST, "Invalid request", {
        issues: parsed.error.issues,
      });
    }

    try {
      await this.service.deleteMerchantRule(
        c.env,
        c.get("user").id,
        parsed.data.id,
        parsed.data.ruleId,
      );
      return apiResponse(c, StatusCodes.OK, "Merchant rule deleted", null);
    } catch (error) {
      return this.errorResponse(c, error);
    }
  }
}
