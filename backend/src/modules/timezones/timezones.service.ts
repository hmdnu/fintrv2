import type { ListTimezonesQuery } from "./timezones.dto";

export type TimezonePage = {
  readonly timezones: readonly string[];
  readonly limit: number;
  readonly offset: number;
  readonly total: number;
  readonly hasMore: boolean;
};

function getRuntimeCatalog(): readonly string[] {
  if (typeof Intl.supportedValuesOf !== "function") {
    throw new Error("Timezone catalog is unavailable");
  }
  return Intl.supportedValuesOf("timeZone");
}

export class TimezonesService {
  constructor(private readonly catalog?: readonly string[]) {}

  list(input: ListTimezonesQuery): TimezonePage {
    const catalog = this.catalog ?? getRuntimeCatalog();
    if (catalog.length === 0) {
      throw new Error("Timezone catalog is unavailable");
    }

    const candidates = new Set(catalog);
    if (input.include !== undefined) {
      candidates.add(input.include);
    }

    const search = input.search.trim().toLowerCase();
    const matching = [...candidates].filter((timezone) =>
      timezone.toLowerCase().includes(search),
    );
    matching.sort((left, right) => {
      if (left === input.include) return -1;
      if (right === input.include) return 1;
      return left < right ? -1 : left > right ? 1 : 0;
    });

    const timezones = matching.slice(
      input.offset,
      input.offset + input.limit,
    );
    return {
      timezones,
      limit: input.limit,
      offset: input.offset,
      total: matching.length,
      hasMore: input.offset + timezones.length < matching.length,
    };
  }
}
