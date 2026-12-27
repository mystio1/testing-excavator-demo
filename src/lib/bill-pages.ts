import { PAGE_SIZES, type PageKind } from "@/components/bill/themed-doc";

/**
 * Splits a themed document (components/bill/themed-doc.tsx) into real pages: the letterhead on the
 * first, the table header on every one, the totals and signatures on the last, and never a row cut
 * in half. Print and PDF both use these pages, so they always agree.
 */

export const themedDocIn = (node: ParentNode): HTMLElement | null => node.querySelector<HTMLElement>("[data-bill-doc]");
export const pageKindOf = (doc: HTMLElement) => doc.dataset.page as PageKind;

/** Off screen but laid out, so it can be measured. */
function stage(): HTMLElement {
  const el = document.createElement("div");
  el.setAttribute("aria-hidden", "true");
  el.style.cssText = "position:absolute;left:-20000px;top:0;";
  document.body.append(el);
  return el;
}

const imagesReady = (root: HTMLElement) =>
  Promise.all([...root.querySelectorAll("img")].map((img) => img.decode().catch(() => undefined)));

/** The pages, attached to an off-screen element. Call `remove()` when done with them. */
export async function paginate(source: HTMLElement): Promise<{ pages: HTMLElement[]; kind: PageKind; remove: () => void }> {
  const kind = pageKindOf(source);
  const size = PAGE_SIZES[kind];
  const host = stage();
  const master = source.cloneNode(true) as HTMLElement;
  master.querySelectorAll("[data-screen-only]").forEach((el) => el.remove());
  master.style.transform = "none";
  host.append(master);
  await imagesReady(host);
  const remove = () => host.remove();

  if (size.height === null) return { pages: [master], kind, remove };

  const rows = [...master.querySelectorAll<HTMLElement>("tbody > tr")];
  const last = [...master.querySelectorAll<HTMLElement>('[data-part="last"]')];
  rows.forEach((r) => r.remove());
  last.forEach((el) => el.remove());
  const number = master.querySelector(".bt-number")?.textContent ?? "";
  const title = master.querySelector(".bt-title-text")?.textContent ?? "";

  const pages: HTMLElement[] = [];
  const open = () => {
    const page = master.cloneNode(true) as HTMLElement;
    page.classList.add("bt-fixed");
    page.style.height = `${size.height}px`;
    if (pages.length > 0) {
      page.dataset.continued = "";
      page.querySelectorAll('[data-part="first"]').forEach((el) => el.remove());
      const cont = document.createElement("p");
      cont.className = "bt-cont";
      cont.textContent = `${title} ${number} (continued)`;
      page.querySelector('[data-part="body"]')!.prepend(cont);
    }
    host.append(page);
    pages.push(page);
    return page;
  };
  const bodyOf = (page: HTMLElement) => page.querySelector<HTMLElement>('[data-part="body"]')!;
  const tbodyOf = (page: HTMLElement) => page.querySelector<HTMLElement>("tbody")!;
  /** Text too long for even a page of its own is made smaller rather than cut off. */
  const shrinkToFit = (page: HTMLElement) => {
    let scale = Number(page.style.getPropertyValue("--s")) || 1;
    for (let i = 0; i < 25 && overflows(page); i++) page.style.setProperty("--s", String((scale *= 0.92)));
  };
  const overflows = (page: HTMLElement) => bodyOf(page).scrollHeight > bodyOf(page).clientHeight + 1;

  let page = open();
  for (const row of rows) {
    tbodyOf(page).append(row);
    if (!overflows(page)) continue;
    if (tbodyOf(page).children.length === 1) {
      shrinkToFit(page);
      continue;
    }
    // A machine's heading goes with its first line, never alone at the foot of a page.
    const before = row.previousElementSibling as HTMLElement | null;
    const heading = before?.dataset.row === "group" && before.previousElementSibling ? before : null;
    page = open();
    if (heading) tbodyOf(page).append(heading);
    tbodyOf(page).append(row);
  }
  for (const part of last) {
    bodyOf(page).append(part);
    if (!overflows(page)) continue;
    const previous = page;
    page = open();
    // Totals never stand on a page without any of the work they add up.
    const carry = part === last[0] && tbodyOf(previous).children.length > 1 ? tbodyOf(previous).lastElementChild : null;
    if (carry) {
      tbodyOf(page).append(carry);
      const heading = tbodyOf(previous).lastElementChild as HTMLElement | null;
      if (heading?.dataset.row === "group") tbodyOf(page).prepend(heading);
    } else page.querySelector('[data-part="table"]')!.remove();
    bodyOf(page).append(part);
    if (overflows(page)) shrinkToFit(page);
  }
  if (pages.length > 1) {
    pages.forEach((p, i) => {
      p.querySelector("[data-page-number]")!.textContent = `Page ${i + 1} of ${pages.length}`;
    });
  }
  master.remove();
  return { pages, kind, remove };
}

/** Prints a themed document from its ready-made pages. `print` opens the print dialog. */
export async function printThemedDoc(source: HTMLElement, print: () => void | Promise<void>) {
  const { pages, kind, remove } = await paginate(source);
  const { mm } = PAGE_SIZES[kind];
  const root = document.createElement("div");
  root.className = "bt-print-root";
  const style = document.createElement("style");
  const height = mm[1] ?? Math.ceil((pages[0].offsetHeight * mm[0]) / PAGE_SIZES[kind].width) + 1;
  style.textContent = `@page { size: ${mm[0]}mm ${height}mm; margin: 0; }`;
  root.append(style, ...pages);
  remove();
  document.body.append(root);
  document.body.classList.add("bt-printing");
  const done = () => {
    document.body.classList.remove("bt-printing");
    root.remove();
    window.removeEventListener("afterprint", done);
    window.removeEventListener("focus", done);
  };
  window.addEventListener("afterprint", done);
  try {
    await print();
    // Android's print bridge has no afterprint event: tidy up when the app is used again.
    window.addEventListener("focus", done);
  } catch (error) {
    done();
    throw error;
  }
}
