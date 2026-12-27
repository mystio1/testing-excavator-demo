/** The business's payment QR as printed on a bill: on white with a clear edge, so phones can read it. */
export function PaymentQr({ src }: { src: string }) {
  return (
    <figure style={{ flex: "none", width: 112, textAlign: "center" }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="Payment QR code" style={{ width: 112, height: 112, objectFit: "contain", padding: 4, background: "#fff" }} />
      <figcaption style={{ fontWeight: 600, fontSize: 11 }}>Scan to pay</figcaption>
    </figure>
  );
}
