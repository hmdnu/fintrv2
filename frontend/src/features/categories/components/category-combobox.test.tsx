import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { Category } from "../api";
import { CategoryCombobox, type CategoryKind } from "./category-combobox";

function category(
  id: string,
  name: string,
  kind: CategoryKind,
): Category {
  return {
    id,
    name,
    kind,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

const CATEGORIES: Category[] = [
  category("cat-food", "Food", "expense"),
  category("cat-coffee", "Coffee", "expense"),
  category("cat-salary", "Salary", "income"),
];

type HarnessProps = {
  initialValue?: string | null;
  categories?: readonly Category[];
  kind?: CategoryKind;
  unavailableCategoryId?: string | null;
  disabled?: boolean;
  onValueChange?: (value: string | null) => void;
};

function Harness({
  initialValue = null,
  categories = CATEGORIES,
  kind = "expense",
  unavailableCategoryId = null,
  disabled = false,
  onValueChange,
}: HarnessProps) {
  const [value, setValue] = useState<string | null>(initialValue);
  return (
    <>
      <label htmlFor="category">Expense category</label>
      <CategoryCombobox
        id="category"
        categories={categories}
        kind={kind}
        value={value}
        onValueChange={(next) => {
          setValue(next);
          onValueChange?.(next);
        }}
        unavailableCategoryId={unavailableCategoryId}
        disabled={disabled}
        ariaInvalid={false}
        ariaDescribedBy="category-help"
      />
      <p id="category-help">Only expense categories are shown.</p>
    </>
  );
}

async function openCombobox() {
  const user = userEvent.setup();
  const trigger = screen.getByRole("combobox", { name: "Expense category" });
  await user.click(trigger);
  const search = await screen.findByRole("combobox", {
    name: "Search categories",
  });
  return { user, trigger, search };
}

describe("CategoryCombobox", () => {
  it("filters cached categories by kind and search, then selects a value", async () => {
    const onValueChange = vi.fn();
    render(<Harness onValueChange={onValueChange} />);

    const trigger = screen.getByRole("combobox", { name: "Expense category" });
    expect(trigger).toHaveTextContent("Uncategorized");
    expect(trigger).toHaveAttribute("aria-haspopup", "listbox");
    expect(trigger).toHaveAttribute("aria-describedby", "category-help");

    const { user, search } = await openCombobox();
    expect(search).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    const listbox = screen.getByRole("listbox", { name: "Category options" });
    expect(trigger).toHaveAttribute("aria-controls", listbox.id);
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual(["Uncategorized", "Food", "Coffee"]);
    expect(screen.queryByRole("option", { name: "Salary" })).toBeNull();
    expect(screen.getByRole("option", { name: "Uncategorized" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await user.type(search, "cof");
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(
      ["Coffee"],
    );

    await user.click(screen.getByRole("option", { name: "Coffee" }));

    expect(onValueChange).toHaveBeenCalledWith("cat-coffee");
    expect(trigger).toHaveTextContent("Coffee");
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(
      screen.queryByRole("listbox", { name: "Category options" }),
    ).not.toBeInTheDocument();

    await user.click(trigger);
    const reopenedSearch = await screen.findByRole("combobox", {
      name: "Search categories",
    });
    expect(reopenedSearch).toHaveValue("");
    expect(screen.getByRole("option", { name: "Coffee" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("supports ArrowUp, ArrowDown, Home, End, Enter, Escape, and active-descendant updates", async () => {
    const onValueChange = vi.fn();
    render(<Harness onValueChange={onValueChange} />);

    const { user, trigger, search } = await openCombobox();
    const uncategorized = screen.getByRole("option", { name: "Uncategorized" });
    const food = screen.getByRole("option", { name: "Food" });
    const coffee = screen.getByRole("option", { name: "Coffee" });

    expect(search).toHaveAttribute("aria-activedescendant", uncategorized.id);
    expect(search).toHaveAttribute("aria-haspopup", "listbox");
    expect(search).toHaveAttribute("aria-controls", screen.getByRole("listbox").id);

    await user.keyboard("{ArrowDown}");
    expect(search).toHaveAttribute("aria-activedescendant", food.id);

    await user.keyboard("{End}");
    expect(search).toHaveAttribute("aria-activedescendant", coffee.id);

    await user.keyboard("{ArrowDown}");
    expect(search).toHaveAttribute("aria-activedescendant", coffee.id);

    await user.keyboard("{Home}");
    expect(search).toHaveAttribute("aria-activedescendant", uncategorized.id);

    await user.keyboard("{ArrowUp}");
    expect(search).toHaveAttribute("aria-activedescendant", uncategorized.id);

    await user.keyboard("{ArrowDown}{Enter}");
    expect(onValueChange).toHaveBeenCalledWith("cat-food");
    expect(trigger).toHaveTextContent("Food");
    await waitFor(() => expect(trigger).toHaveFocus());

    await user.click(trigger);
    await screen.findByRole("combobox", { name: "Search categories" });
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Choose category" }),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("maps Uncategorized back to a null selection", async () => {
    const onValueChange = vi.fn();
    render(
      <Harness initialValue="cat-food" onValueChange={onValueChange} />,
    );

    const { user, trigger } = await openCombobox();
    expect(trigger).toHaveTextContent("Food");
    await user.click(screen.getByRole("option", { name: "Uncategorized" }));

    expect(onValueChange).toHaveBeenCalledWith(null);
    expect(trigger).toHaveTextContent("Uncategorized");
  });

  it("reports no matching categories without dropping Uncategorized for an empty list", async () => {
    render(<Harness />);
    const { user, search } = await openCombobox();

    await user.type(search, "zzz");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByText("No matching categories")).toBeVisible();
    expect(screen.queryByText("No categories available")).toBeNull();

    await user.clear(search);
    expect(screen.getAllByRole("option")).toHaveLength(3);
    expect(screen.queryByText("No matching categories")).toBeNull();
  });

  it("keeps Uncategorized and explains an empty category list", async () => {
    render(<Harness categories={[]} />);
    await openCombobox();

    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual(["Uncategorized"]);
    expect(screen.getByText("No categories available")).toBeVisible();
    expect(screen.queryByText("No matching categories")).toBeNull();
  });

  it("preserves an unavailable selected category instead of clearing it", async () => {
    render(
      <Harness initialValue="cat-deleted" unavailableCategoryId="cat-deleted" />,
    );

    const trigger = screen.getByRole("combobox", { name: "Expense category" });
    expect(trigger).toHaveTextContent("Unavailable category");

    const { user } = await openCombobox();
    const unavailable = screen.getByRole("option", {
      name: "Unavailable category",
    });
    expect(unavailable).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{Escape}");
    expect(trigger).toHaveTextContent("Unavailable category");
  });

  it("opens from the closed trigger with arrows and initializes the active option", async () => {
    render(<Harness />);
    const user = userEvent.setup();
    const trigger = screen.getByRole("combobox", { name: "Expense category" });
    trigger.focus();

    await user.keyboard("{ArrowDown}");
    const search = await screen.findByRole("combobox", {
      name: "Search categories",
    });
    expect(search).toHaveFocus();
    expect(search).toHaveAttribute(
      "aria-activedescendant",
      screen.getByRole("option", { name: "Uncategorized" }).id,
    );

    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
    await user.keyboard("{ArrowUp}");
    const reopened = await screen.findByRole("combobox", {
      name: "Search categories",
    });
    expect(reopened).toHaveAttribute(
      "aria-activedescendant",
      screen.getByRole("option", { name: "Coffee" }).id,
    );
  });

  it("preserves focus destination when an outside click closes the picker", async () => {
    render(
      <>
        <Harness />
        <button type="button">Outside action</button>
      </>,
    );
    const { user } = await openCombobox();
    const outside = screen.getByRole("button", { name: "Outside action" });

    await user.click(outside);

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Choose category" }),
      ).not.toBeInTheDocument(),
    );
    expect(outside).toHaveFocus();
  });

  it("preserves focus destination when Tab closes the picker", async () => {
    render(
      <>
        <Harness />
        <button type="button">Outside action</button>
      </>,
    );
    const { user, search } = await openCombobox();
    const outside = screen.getByRole("button", { name: "Outside action" });
    expect(search).toHaveFocus();

    await user.tab();

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Choose category" }),
      ).not.toBeInTheDocument(),
    );
    expect(outside).toHaveFocus();
  });

  it("disables the trigger while categories load", async () => {
    render(<Harness disabled />);
    const trigger = screen.getByRole("combobox", { name: "Expense category" });
    expect(trigger).toBeDisabled();
    expect(trigger).toHaveTextContent("Uncategorized");
  });
});
