import { CheckIcon, ChevronDownIcon } from "lucide-react";
import {
  useId,
  useMemo,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type { Category } from "../api";

const SEARCH_MAX_LENGTH = 100;
const UNCATEGORIZED_LABEL = "Uncategorized";
const UNAVAILABLE_LABEL = "Unavailable category";

export type CategoryKind = Category["kind"];

export type CategoryComboboxProps = {
  id: string;
  categories: readonly Category[];
  kind: CategoryKind;
  value: string | null;
  onValueChange: (value: string | null) => void;
  unavailableCategoryId?: string | null;
  disabled?: boolean;
  ariaInvalid?: boolean;
  ariaDescribedBy?: string;
};

type CategoryOption = {
  readonly value: string | null;
  readonly label: string;
};

type CategoryComboboxContentProps = {
  categories: readonly Category[];
  kind: CategoryKind;
  value: string | null;
  unavailableCategoryId: string | null;
  onValueChange: (value: string | null) => void;
  onClose: () => void;
  idBase: string;
  initialActive: "first" | "last" | null;
};

export function CategoryCombobox({
  id,
  categories,
  kind,
  value,
  onValueChange,
  unavailableCategoryId = null,
  disabled = false,
  ariaInvalid,
  ariaDescribedBy,
}: CategoryComboboxProps) {
  const [open, setOpen] = useState(false);
  const [initialActive, setInitialActive] = useState<"first" | "last" | null>(
    null,
  );
  const idBase = useId();
  const listboxId = `${idBase}-listbox`;

  const selectedCategory =
    value === null
      ? null
      : (categories.find((category) => category.id === value) ?? null);
  const triggerLabel = selectedCategory
    ? selectedCategory.name
    : value !== null && value === unavailableCategoryId
      ? UNAVAILABLE_LABEL
      : UNCATEGORIZED_LABEL;

  function close() {
    setOpen(false);
    setInitialActive(null);
  }

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) setInitialActive(null);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          role="combobox"
          variant="outline"
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          aria-invalid={ariaInvalid}
          aria-describedby={ariaDescribedBy}
          className="min-h-11 w-full justify-between md:min-h-0"
          onKeyDown={(event) => {
            if (
              open ||
              disabled ||
              (event.key !== "ArrowDown" && event.key !== "ArrowUp")
            ) {
              return;
            }
            event.preventDefault();
            setInitialActive(event.key === "ArrowDown" ? "first" : "last");
            setOpen(true);
          }}
        >
          <span className="truncate">{triggerLabel}</span>
          <ChevronDownIcon className="ml-2 size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        role="dialog"
        aria-label="Choose category"
        loopFocus={false}
        align="start"
        sideOffset={4}
        className="max-h-72 w-[var(--radix-popover-trigger-width)] gap-0 overflow-hidden p-0"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          document.getElementById(`${idBase}-search`)?.focus();
        }}
      >
        {open ? (
          <CategoryComboboxContent
            categories={categories}
            kind={kind}
            value={value}
            unavailableCategoryId={unavailableCategoryId}
            onValueChange={onValueChange}
            onClose={close}
            idBase={idBase}
            initialActive={initialActive}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

function CategoryComboboxContent({
  categories,
  kind,
  value,
  unavailableCategoryId,
  onValueChange,
  onClose,
  idBase,
  initialActive,
}: CategoryComboboxContentProps) {
  const [searchInput, setSearchInput] = useState("");

  const { items, kindCategoryCount } = useMemo(() => {
    const kindCategories = categories.filter(
      (category) => category.kind === kind,
    );
    const options: CategoryOption[] = [
      { value: null, label: UNCATEGORIZED_LABEL },
    ];
    if (
      unavailableCategoryId !== null &&
      !kindCategories.some((category) => category.id === unavailableCategoryId)
    ) {
      options.push({
        value: unavailableCategoryId,
        label: UNAVAILABLE_LABEL,
      });
    }
    for (const category of kindCategories) {
      options.push({ value: category.id, label: category.name });
    }
    return { items: options, kindCategoryCount: kindCategories.length };
  }, [categories, kind, unavailableCategoryId]);

  const normalizedSearch = searchInput
    .trim()
    .toLowerCase()
    .slice(0, SEARCH_MAX_LENGTH);
  const options = useMemo(
    () =>
      normalizedSearch
        ? items.filter((option) =>
            option.label.toLowerCase().includes(normalizedSearch),
          )
        : items,
    [items, normalizedSearch],
  );

  const [activeIndexState, setActiveIndex] = useState(() => {
    if (initialActive === "first") return 0;
    if (initialActive === "last") return Math.max(0, items.length - 1);
    const selectedIndex = items.findIndex((option) => option.value === value);
    return selectedIndex < 0 ? 0 : selectedIndex;
  });
  const activeIndex = Math.min(
    activeIndexState,
    Math.max(0, options.length - 1),
  );
  const activeOptionId =
    options.length > 0
      ? `${idBase}-option-${activeIndex}`
      : undefined;

  function moveActive(nextIndex: number) {
    if (options.length === 0) return;
    const next = Math.max(0, Math.min(nextIndex, options.length - 1));
    setActiveIndex(next);
    document
      .getElementById(`${idBase}-option-${next}`)
      ?.scrollIntoView({ block: "nearest" });
  }

  function selectOption(option: CategoryOption | undefined) {
    if (!option) return;
    onValueChange(option.value);
    onClose();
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
    if (event.key === "Home") {
      event.preventDefault();
      moveActive(0);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      moveActive(options.length - 1);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      selectOption(options[activeIndex] ?? options[0]);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  }

  const showNoCategoriesAvailable =
    kindCategoryCount === 0 && normalizedSearch === "";

  return (
    <>
      <div className="shrink-0 border-b p-2">
        <Input
          id={`${idBase}-search`}
          type="search"
          role="combobox"
          aria-label="Search categories"
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-expanded="true"
          aria-controls={`${idBase}-listbox`}
          aria-activedescendant={activeOptionId}
          value={searchInput}
          onChange={(event) => {
            setSearchInput(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={handleSearchKeyDown}
          maxLength={SEARCH_MAX_LENGTH}
          autoComplete="off"
          placeholder="Search categories"
          className="min-h-11 md:min-h-0"
        />
      </div>
      <div
        id={`${idBase}-listbox`}
        role="listbox"
        aria-label="Category options"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1"
      >
        {options.map((option, index) => (
          <Button
            key={option.value ?? "none"}
            id={`${idBase}-option-${index}`}
            type="button"
            role="option"
            aria-selected={option.value === value}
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
            <span className="truncate">{option.label}</span>
            {option.value === value ? (
              <CheckIcon className="ml-auto size-4 shrink-0" />
            ) : null}
          </Button>
        ))}
      </div>
      {options.length === 0 || showNoCategoriesAvailable ? (
        <p
          role="status"
          className="shrink-0 border-t px-3 py-2 text-sm text-muted-foreground"
        >
          {options.length === 0
            ? "No matching categories"
            : "No categories available"}
        </p>
      ) : null}
    </>
  );
}
