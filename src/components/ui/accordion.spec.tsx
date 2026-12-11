/** @vitest-environment happy-dom */

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "./accordion";

type TriggerProps = Parameters<typeof AccordionTrigger>[0];

function renderAccordion(triggerProps: Partial<TriggerProps> = {}) {
  return render(
    <Accordion>
      <AccordionItem value="a">
        <AccordionTrigger {...triggerProps}>Section A</AccordionTrigger>
        <AccordionContent>Body A</AccordionContent>
      </AccordionItem>
    </Accordion>,
  );
}

function triggerEl() {
  return screen.getByRole("button", { name: /section a/i });
}

function iconClasses(trigger: HTMLElement) {
  const right = trigger.querySelector("svg.lucide-chevron-right");
  const down = trigger.querySelector("svg.lucide-chevron-down");
  return {
    right: right?.getAttribute("class") ?? "",
    down: down?.getAttribute("class") ?? "",
  };
}

afterEach(cleanup);

describe("Accordion", () => {
  it("renders a right chevron that hides when expanded and a down chevron that shows when expanded", () => {
    renderAccordion();
    const { right, down } = iconClasses(triggerEl());
    expect(right).toContain("group-aria-expanded/accordion-trigger:hidden");
    expect(down).toContain("hidden");
    expect(down).toContain("group-aria-expanded/accordion-trigger:inline");
  });

  it("toggles aria-expanded and reveals the panel when the trigger is clicked", async () => {
    const user = userEvent.setup();
    renderAccordion();
    expect(triggerEl()).toHaveAttribute("aria-expanded", "false");

    await user.click(triggerEl());

    expect(triggerEl()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Body A")).toBeVisible();
  });

  it("closes a controlled accordion and drives the height transition from the panel, not a keyframe", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <Accordion value={["a"]} onValueChange={onValueChange}>
        <AccordionItem value="a">
          <AccordionTrigger>Section A</AccordionTrigger>
          <AccordionContent className="pb-0">Body A</AccordionContent>
        </AccordionItem>
      </Accordion>,
    );
    const panel = screen.getByText("Body A").parentElement as HTMLElement;
    const classes = panel.className.split(/\s+/);
    expect(classes).toContain("data-ending-style:h-0");
    expect(classes).toContain("data-starting-style:h-0");
    expect(classes).toContain("transition-[block-size]");
    expect(classes).toContain("motion-reduce:transition-none");
    expect(panel.className).not.toContain("animate-accordion");
    expect(screen.getByText("Body A").className).toContain("pb-0");

    await user.click(triggerEl());

    expect(onValueChange).toHaveBeenCalledWith([], expect.anything());
  });

  it("places the chevrons after the label by default and before it with chevronLeft", () => {
    const { unmount } = renderAccordion();
    const trailing = triggerEl();
    expect(trailing.lastElementChild?.tagName.toLowerCase()).toBe("svg");
    expect(trailing.firstChild?.nodeType).toBe(Node.TEXT_NODE);
    unmount();

    renderAccordion({ chevronLeft: true });
    const leading = triggerEl();
    expect(leading.firstElementChild?.tagName.toLowerCase()).toBe("svg");
    expect(leading.lastChild?.nodeType).toBe(Node.TEXT_NODE);
    expect(leading.className).toContain("mr-0");
  });

  it("renders an action sibling outside the trigger and applies className to the header", () => {
    renderAccordion({
      action: <button type="button">Do thing</button>,
      className: "custom-header",
    });
    const action = screen.getByRole("button", { name: "Do thing" });
    expect(triggerEl()).not.toContainElement(action);
    expect(action.parentElement?.className).toContain("custom-header");
    expect(triggerEl().className).not.toContain("custom-header");
  });

  it("applies className to the trigger itself when there is no action", () => {
    renderAccordion({ className: "custom-trigger" });
    expect(triggerEl().className).toContain("custom-trigger");
  });
});
