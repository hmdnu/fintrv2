import { useInfiniteQuery } from "@tanstack/react-query";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type UIEvent as ReactUIEvent,
} from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  fetchTimezones,
  TIMEZONE_PAGE_SIZE,
  timezonesKeys,
} from "../api";

const SEARCH_DEBOUNCE_MS = 250;
const SEARCH_MAX_LENGTH = 100;
const SCROLL_THRESHOLD_PX = 24;
const LOADING_ROW_COUNT = 5;

export type TimezoneComboboxProps = {
  id: string;
  value: string;
  onValueChange: (value: string) => void;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
};

type TimezoneComboboxContentProps = {
  value: string;
  onValueChange: (value: string) => void;
  onClose: () => void;
};

export function TimezoneCombobox({
  id,
  value,
  onValueChange,
  "aria-invalid": ariaInvalid,
  "aria-describedby": ariaDescribedBy,
}: TimezoneComboboxProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
          id={id}
          type="button"
          variant="outline"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls="settings-timezone-popover"
          aria-invalid={ariaInvalid}
          aria-describedby={ariaDescribedBy}
          className="min-h-11 w-full justify-between md:min-h-0"
        >
          <span className="truncate">{value}</span>
          <ChevronDownIcon className="ml-2 size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        id="settings-timezone-popover"
        role="dialog"
        aria-label="Choose timezone"
        align="start"
        sideOffset={4}
        className="max-h-72 w-[var(--radix-popover-trigger-width)] gap-0 overflow-hidden p-0"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          document.getElementById("settings-timezone-search")?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          triggerRef.current?.focus();
        }}
      >
        {open ? (
          <TimezoneComboboxContent
            key={value}
            value={value}
            onValueChange={onValueChange}
            onClose={() => setOpen(false)}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

function TimezoneComboboxContent({
  value,
  onValueChange,
  onClose,
}: TimezoneComboboxContentProps) {
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [activeIndexState, setActiveIndex] = useState(0);
  const normalizedSearch = debouncedSearch
    .trim()
    .slice(0, SEARCH_MAX_LENGTH);
  const searchPending =
    searchInput.trim().slice(0, SEARCH_MAX_LENGTH) !== normalizedSearch;

  const query = useInfiniteQuery({
    queryKey: timezonesKeys.page(value, normalizedSearch),
    queryFn: ({ pageParam }) =>
      fetchTimezones({
        include: value,
        search: normalizedSearch,
        offset: pageParam,
        limit: TIMEZONE_PAGE_SIZE,
      }),
    enabled: true,
    initialPageParam: 0,
    gcTime: 0,
    getNextPageParam: (lastPage) =>
      lastPage.hasMore
        ? lastPage.offset + lastPage.timezones.length
        : undefined,
  });

  const pages = query.data?.pages;
  const options = useMemo(
    () => pages?.flatMap((page) => page.timezones) ?? [],
    [pages],
  );
  const total = pages?.[0]?.total ?? 0;
  const activeIndex = Math.min(
    activeIndexState,
    Math.max(0, options.length - 1),
  );
  const hasOptions = options.length > 0;
  const initialLoading = searchPending || (query.isPending && !hasOptions);
  const initialError = !searchPending && query.isError && !hasOptions;
  const nextPageError =
    query.isFetchNextPageError && hasOptions && !query.isFetchingNextPage;
  const activeOptionId =
    activeIndex >= 0 && activeIndex < options.length
      ? `settings-timezone-option-${activeIndex}`
      : undefined;

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput]);

  function selectOption(option: string) {
    onValueChange(option);
    onClose();
  }

  function moveActive(nextIndex: number) {
    if (initialLoading || options.length === 0) return;
    const next = Math.max(0, Math.min(nextIndex, options.length - 1));
    setActiveIndex(next);
    document
      .getElementById(`settings-timezone-option-${next}`)
      ?.scrollIntoView({ block: "nearest" });
  }

  function handleSearchKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveActive(activeIndex + 1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      moveActive(activeIndex - 1);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const option = options[activeIndex] ?? options[0];
      if (!initialLoading && option) selectOption(option);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  }

  function handleScroll(event: ReactUIEvent<HTMLDivElement>) {
    if (initialLoading || initialError || nextPageError) return;
    const element = event.currentTarget;
    if (
      element.scrollTop + element.clientHeight <
      element.scrollHeight - SCROLL_THRESHOLD_PX
    ) {
      return;
    }
    if (query.hasNextPage && !query.isFetchingNextPage) {
      void query.fetchNextPage();
    }
  }

  let statusText = `Showing ${options.length} of ${total} timezones`;
  if (initialLoading) statusText = "Loading timezones…";
  else if (initialError) statusText = "No timezones loaded";

  return (
    <>
      <div className="shrink-0 border-b p-2">
        <Input
          id="settings-timezone-search"
          type="search"
          role="combobox"
          aria-label="Search timezones"
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-expanded="true"
          aria-controls="settings-timezone-listbox"
          aria-describedby="settings-timezone-search-help"
          aria-activedescendant={activeOptionId}
          value={searchInput}
          onChange={(event) => {
            setSearchInput(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={handleSearchKeyDown}
          maxLength={SEARCH_MAX_LENGTH}
          autoComplete="off"
          placeholder="Search timezones"
          className="min-h-11 md:min-h-0"
        />
      </div>
      <div
        id="settings-timezone-listbox"
        role="listbox"
        aria-label="Timezone options"
        aria-busy={initialLoading || query.isFetchingNextPage}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1"
      >
        {initialLoading ? (
          <div className="flex flex-col gap-1 p-1">
            {Array.from({ length: LOADING_ROW_COUNT }, (_, index) => (
              <Skeleton
                key={index}
                className="h-9 min-h-11 w-full md:min-h-0"
              />
            ))}
          </div>
        ) : initialError ? (
          <div
            className="flex flex-col items-start gap-2 p-3"
            role="alert"
          >
            <p className="text-sm text-destructive">
              Unable to load timezones
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11 md:min-h-0"
              onClick={() => void query.refetch()}
            >
              Retry
            </Button>
          </div>
        ) : !hasOptions ? (
          <p className="p-3 text-sm text-muted-foreground" role="status">
            No matching timezones
          </p>
        ) : (
          <>
            {options.map((option, index) => (
              <Button
                key={option}
                id={`settings-timezone-option-${index}`}
                type="button"
                role="option"
                aria-selected={option === value}
                tabIndex={-1}
                variant="ghost"
                className={cn(
                  "h-auto min-h-11 w-full justify-start rounded-none px-3 py-2 text-left font-normal md:min-h-0",
                  activeIndex === index && "bg-accent text-accent-foreground",
                )}
                onMouseEnter={() => setActiveIndex(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => selectOption(option)}
              >
                <span className="truncate">{option}</span>
                {option === value ? (
                  <CheckIcon className="ml-auto size-4 shrink-0" />
                ) : null}
              </Button>
            ))}
            {query.isFetchingNextPage ? (
              <p
                className="p-3 text-sm text-muted-foreground"
                role="status"
              >
                Loading more timezones…
              </p>
            ) : null}
            {nextPageError ? (
              <div
                className="flex flex-col items-start gap-2 p-3"
                role="alert"
              >
                <p className="text-sm text-destructive">
                  Unable to load more timezones
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-11 md:min-h-0"
                  onClick={() => void query.fetchNextPage()}
                >
                  Retry
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
      <p
        id="settings-timezone-search-help"
        role="status"
        aria-live="polite"
        className="shrink-0 border-t px-3 py-2 text-xs text-muted-foreground"
      >
        {statusText}
      </p>
    </>
  );
}
