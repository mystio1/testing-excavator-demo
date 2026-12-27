import { PaymentQr } from "./payment-qr";
import type { CSSProperties } from "react";
import Link from "next/link";
import { ORIGINAL_LOOK, inkOf, textOn, tintOf, type BillBranding, type ThemeId } from "@/lib/bill-themes";
import type { DocData } from "@/lib/bill-doc";
import { billDay } from "@/lib/bill-layout";
import { cn } from "@/lib/utils";
import "./bill-themes.css";

/** Page size in CSS px at 96 dpi. The slip is an 80 mm roll, as long as it needs to be. */
export const PAGE_SIZES = {
  a4: { width: 794, height: 1123, mm: [210, 297] },
  land: { width: 1123, height: 794, mm: [297, 210] },
  slip: { width: 302, height: null, mm: [80, null] },
} as const;
export type PageKind = keyof typeof PAGE_SIZES;
export const pageOf = (theme: ThemeId): PageKind => (theme === "land" ? "land" : theme === "slip" ? "slip" : "a4");

/** The theme a document prints with; the older layout exists for bills only, so others use Classic. */
export const themeFor = (b: BillBranding): ThemeId => (b.themeId === ORIGINAL_LOOK ? "classic" : b.themeId);

/**
 * Every themed document, for the settings preview, the bill page, print and PDF. One structure for
 * all themes: each theme is one CSS class (bill-themes.css). All text is rendered by React, so
 * anything a user typed is escaped.
 *
 * `data-part` / `data-row` mark what lib/bill-pages.ts moves when it splits the document into pages.
 */
export function ThemedDoc({
  doc,
  branding,
  preview,
  editLinks,
}: {
  doc: DocData;
  branding: BillBranding;
  /** Stamp "Preview" on it: a premium look a free business is only trying out. */
  preview?: boolean;
  /** Show "+ Add logo" / "+ Add signature" (on screen only, never in print or PDF). */
  editLinks?: boolean;
}) {
  const { letterhead: lh } = doc;
  const { show } = branding;
  const theme = themeFor(branding);
  const page = pageOf(theme);
  const both = branding.logoPosition === "both";
  const logo = both ? lh.logoLeftUrl : (lh.logoLeftUrl ?? lh.logoRightUrl);
  const rightLogo = both ? lh.logoRightUrl : null;
  const mark = preview ? "Preview" : (doc.stamp ?? (show.watermark ? lh.businessName : null));
  const bank = show.bank && doc.showPayment ? lh.bankAccount : null;
  const upi = show.bank && doc.showPayment ? lh.upiId : null;
  const qr = doc.showPayment ? lh.paymentQrUrl : null;
  const terms = show.terms ? lh.terms : null;
  const customerSign = show.customerSignature && doc.type !== "receipt";
  // The machine theme prints these on its card instead.
  const onCard = new Set(theme === "machine" && doc.machine ? ["Machine", ...doc.machine.facts.map((f) => f.label)] : []);
  const hasQty = doc.rows.some((r) => r.cells[2] || r.cells[3]);

  return (
    <div
      data-bill-doc
      data-page={page}
      className={cn("bt", `bt-${theme}`, `bt-logo-${branding.logoPosition}`, !hasQty && "bt-plain")}
      style={
        {
          "--c": branding.color,
          "--on": textOn(branding.color),
          "--ink": inkOf(branding.color),
          "--tint": tintOf(branding.color),
          "--s": branding.textScale,
          width: PAGE_SIZES[page].width,
        } as CSSProperties
      }
    >
      <div className="bt-stripe" aria-hidden />
      {mark && (
        <div className="bt-mark" aria-hidden>
          <span>{mark}</span>
        </div>
      )}
      <div className="bt-body" data-part="body">
        <header className="bt-head" data-part="first">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="bt-logo" src={logo} alt="" />
          ) : (
            editLinks && !rightLogo && (
              <Link href="/settings/bill-themes" className="bt-add" data-screen-only>
                + Add logo
              </Link>
            )
          )}
          <div className="bt-biz">
            <p className="bt-name">{lh.businessName}</p>
            {lh.businessTagline && <p>{lh.businessTagline}</p>}
            {lh.businessAddress && <p className="bt-pre">{lh.businessAddress}</p>}
            {show.phone && lh.businessPhone && <p>Phone: {lh.businessPhone}</p>}
            {show.gstin && lh.businessGstin && <p>GSTIN: {lh.businessGstin}</p>}
            {lh.businessState && <p>State: {lh.businessState}</p>}
          </div>
          <div className="bt-title">
            <p className="bt-title-text">{doc.title}</p>
            <p className="bt-number">{doc.number}</p>
            {doc.stamp && <p className="bt-stamp">{doc.stamp}</p>}
            {doc.grand && theme === "total" && (
              <p className="bt-hero">
                <span>{doc.grand.label}</span> {doc.grand.value}
              </p>
            )}
          </div>
          {rightLogo && (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="bt-logo bt-logo-2" src={rightLogo} alt="" />
          )}
        </header>

        {doc.machine && theme === "machine" && (
          <section className="bt-machine-card" data-part="first">
            <p className="bt-machine-name">{doc.machine.name}</p>
            <dl>
              {doc.machine.facts.map((f) => (
                <div key={f.label}>
                  <dt>{f.label}</dt>
                  <dd>{f.value}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        <section className="bt-parties" data-part="first">
          <div className="bt-party">
            <p className="bt-label">{doc.party.label}</p>
            <p className="bt-party-name">{doc.party.name}</p>
            {doc.party.lines
              .filter((l) => (l.kind === "phone" ? show.phone : l.kind === "gstin" ? show.gstin : true))
              .map((l) => (
                <p key={l.text} className="bt-pre">
                  {l.text}
                </p>
              ))}
          </div>
          <dl className="bt-facts">
            {doc.facts.filter((f) => !onCard.has(f.label)).map((f) => (
              <div key={f.label}>
                <dt>{f.label}</dt>
                <dd>{f.value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <table className="bt-items" data-part="table">
          <colgroup>
            <col className="bt-c1" />
            <col className="bt-c2" />
            <col className="bt-c3" />
            <col className="bt-c4" />
            <col className="bt-c5" />
          </colgroup>
          <thead>
            <tr>
              {doc.columns.map((c, i) => (
                <th key={i} className={`bt-t${i + 1}`} scope="col">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {doc.rows.map((r, i) => (
              <tr key={i} data-row={r.kind} className={`bt-${r.kind}`}>
                <td className="bt-t1">
                  <span className="bt-dot" aria-hidden />
                  <span className="bt-sr">{r.cells[0]}</span>
                </td>
                <td className="bt-t2">
                  {r.cells[1]}
                  {(r.cells[2] || r.cells[3]) && (
                    <span className="bt-mini">{[r.cells[2], r.cells[3]].filter(Boolean).join(" x ")}</span>
                  )}
                  {r.note && <span className="bt-note-text">{r.note}</span>}
                </td>
                <td className="bt-t3">{r.cells[2]}</td>
                <td className="bt-t4">{r.cells[3]}</td>
                <td className="bt-t5">{r.cells[4]}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <section className="bt-sums" data-part="last">
          <div className="bt-words">
            {show.words && doc.words && (
              <>
                <p className="bt-label">Amount in words</p>
                <p className="bt-strong">{doc.words}</p>
              </>
            )}
            {doc.notes && (
              <>
                <p className="bt-label bt-gap">Notes</p>
                <p className="bt-pre">{doc.notes}</p>
              </>
            )}
          </div>
          <dl className="bt-totals">
            {doc.totals.map((t) => (
              <div key={t.label}>
                <dt>
                  {t.label}
                  {t.detail && <small>{t.detail}</small>}
                </dt>
                <dd>{t.value}</dd>
              </div>
            ))}
            {doc.grand && (
              <div className="bt-grand">
                <dt>{doc.grand.label}</dt>
                <dd>{doc.grand.value}</dd>
              </div>
            )}
            {doc.after.map((t) => (
              <div key={t.label}>
                <dt>{t.label}</dt>
                <dd>{t.value}</dd>
              </div>
            ))}
          </dl>
        </section>

        {(bank || upi || qr || terms) && (
          <section className="bt-extra" data-part="last">
            {(bank || upi || qr) && (
              <div className="bt-pay">
                {qr && <PaymentQr src={qr} />}
                {(bank || upi) && (
                  <div>
                    <p className="bt-label">Payment details</p>
                    {bank && (
                      <>
                        <p>{[bank.bankName, bank.branch].filter(Boolean).join(", ")}</p>
                        <p>Name: {bank.accountHolderName}</p>
                        <p>
                          A/c: <b>{bank.accountNumber}</b>
                        </p>
                        <p>
                          IFSC: <b>{bank.ifsc}</b>
                        </p>
                      </>
                    )}
                    {upi && (
                      <p>
                        UPI: <b>{upi}</b>
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
            {terms && (
              <div>
                <p className="bt-label">Terms</p>
                <p className="bt-pre">{terms}</p>
              </div>
            )}
          </section>
        )}

        <section className="bt-signs" data-part="last">
          {customerSign ? (
            <div>
              <div className="bt-sign-box">
                {doc.customerSignature && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={doc.customerSignature.imageUrl} alt="Customer signature" />
                )}
              </div>
              <p className="bt-sign-line">Customer signature</p>
              {doc.customerSignature && (
                <p>
                  {doc.customerSignature.signedBy}
                  {doc.customerSignature.signedAt ? `, ${billDay(new Date(doc.customerSignature.signedAt))}` : ""}
                </p>
              )}
            </div>
          ) : (
            <div />
          )}
          <div>
            <div className="bt-sign-box">
              {lh.signatureUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={lh.signatureUrl} alt="Signature" />
              ) : (
                editLinks && (
                  <Link href="/settings/bill-themes" className="bt-add" data-screen-only>
                    + Add signature
                  </Link>
                )
              )}
            </div>
            <p className="bt-sign-line">For {lh.businessName}</p>
          </div>
        </section>
      </div>
      <footer className="bt-end">
        <span>{show.hideTrackmargLine ? "" : "Made with TrackMarg - Excavator Manager"}</span>
        <span data-page-number />
      </footer>
      <div className="bt-stripe bt-stripe-end" aria-hidden />
    </div>
  );
}
